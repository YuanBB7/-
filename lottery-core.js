/*!
 * lottery-core.js
 * 无偏整数权重抽奖核心。
 *
 * 设计要点：
 * 1. 概率严格由整数权重 w_i / Σw 决定，不使用浮点比例做再分配。
 * 2. 使用 32 位随机整数 + 拒绝采样，消除取模偏差。
 * 3. 每次抽取独立同分布；批量抽样与卡方拟合检验共用同一套内核。
 */
(function (root, factory) {
  'use strict';

  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LotteryCore = factory();
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const UINT32_RANGE = 0x100000000;
  const MAX_TOTAL_WEIGHT = 1000000000;
  const MAX_BATCH_DRAWS = 10000000;

  /**
   * 校验权重数组。权重必须是 0 ~ 10 亿之间的整数，总权重必须大于 0。
   * 返回校验后的副本与总权重。
   */
  function validateWeights(weights) {
    if (!Array.isArray(weights)) {
      throw new TypeError('权重必须是一个数组');
    }
    if (weights.length === 0) {
      throw new Error('奖池至少需要一个奖项');
    }

    let total = 0;
    const copy = new Array(weights.length);

    for (let i = 0; i < weights.length; i += 1) {
      const weight = weights[i];

      if (typeof weight !== 'number' || !Number.isInteger(weight)) {
        throw new Error('第 ' + (i + 1) + ' 个奖项的权重必须是整数');
      }
      if (weight < 0) {
        throw new Error('第 ' + (i + 1) + ' 个奖项的权重不能为负数');
      }
      if (weight > MAX_TOTAL_WEIGHT) {
        throw new Error('第 ' + (i + 1) + ' 个奖项的权重不能超过 1,000,000,000');
      }
      if (total + weight > MAX_TOTAL_WEIGHT) {
        throw new Error('总权重不能超过 1,000,000,000');
      }

      total += weight;
      copy[i] = weight;
    }

    if (total <= 0) {
      throw new Error('总权重必须大于 0');
    }

    return { total: total, weights: copy };
  }

  function gcd(a, b) {
    let x = Math.abs(a);
    let y = Math.abs(b);
    while (y !== 0) {
      const next = x % y;
      x = y;
      y = next;
    }
    return x || 1;
  }

  /**
   * 返回权重、概率、既约分数等描述信息。
   */
  function describeWeights(weights) {
    const prepared = validateWeights(weights);
    const total = prepared.total;

    const rows = prepared.weights.map(function (weight, index) {
      const probability = weight / total;
      const divisor = weight === 0 ? 1 : gcd(weight, total);

      return {
        index: index,
        weight: weight,
        total: total,
        probability: probability,
        percent: probability * 100,
        numerator: weight === 0 ? 0 : weight / divisor,
        denominator: weight === 0 ? 1 : total / divisor
      };
    });

    return {
      totalWeight: total,
      weights: prepared.weights,
      probabilities: rows.map(function (row) { return row.probability; }),
      rows: rows
    };
  }

  function hasSecureRandom() {
    return Boolean(
      typeof globalThis !== 'undefined' &&
      globalThis.crypto &&
      typeof globalThis.crypto.getRandomValues === 'function'
    );
  }

  /**
   * Web Crypto 缓冲随机源。一次填充 4096 个 uint32，批量抽样时避免逐次调用。
   */
  function createCryptoUint32Source() {
    const cryptoObject = globalThis.crypto;

    if (!cryptoObject || typeof cryptoObject.getRandomValues !== 'function') {
      throw new Error('当前环境不支持 crypto.getRandomValues');
    }

    const buffer = new Uint32Array(4096);
    let cursor = buffer.length;

    return function nextUint32() {
      if (cursor >= buffer.length) {
        cryptoObject.getRandomValues(buffer);
        cursor = 0;
      }
      const value = buffer[cursor];
      cursor += 1;
      return value;
    };
  }

  /**
   * Math.random 回退源。仍然配合拒绝采样使用；安全性低于 Web Crypto。
   */
  function createMathRandomUint32Source() {
    return function nextUint32() {
      return Math.floor(Math.random() * UINT32_RANGE);
    };
  }

  function createRandomUint32Source() {
    return hasSecureRandom()
      ? createCryptoUint32Source()
      : createMathRandomUint32Source();
  }

  function validateRandomValue(value) {
    if (!Number.isInteger(value) || value < 0 || value >= UINT32_RANGE) {
      throw new RangeError('随机源必须返回 0 到 2^32 - 1 之间的整数');
    }
    return value;
  }

  /**
   * 在累积权重中查找 target 所在的区间。
   * 零权重奖项不会占据任何区间。
   */
  function findCumulativeIndex(cumulative, target) {
    let low = 0;
    let high = cumulative.length - 1;

    while (low < high) {
      const middle = (low + high) >>> 1;
      if (target < cumulative[middle]) {
        high = middle;
      } else {
        low = middle + 1;
      }
    }

    return low;
  }

  function validateCount(count) {
    if (!Number.isInteger(count) || count < 0) {
      throw new TypeError('抽样次数必须是非负整数');
    }
    if (count > MAX_BATCH_DRAWS) {
      throw new RangeError('单次批量抽样不能超过 ' + MAX_BATCH_DRAWS.toLocaleString('en-US') + ' 次');
    }
  }

  /**
   * 创建一个抽奖器。
   *
   * options.randomU32 可注入一个返回 uint32 的函数，便于测试与审计。
   * 返回的对象内含：
   * - drawIndex(): 抽一个奖项下标
   * - draw(): 抽一个奖项，返回下标、权重、概率
   * - drawMany(count): 抽多次，返回下标数组
   * - drawBatch(count): 抽多次，返回各奖项命中次数
   */
  function createDrawer(weights, options) {
    const description = describeWeights(weights);
    const total = description.totalWeight;
    const source = options && typeof options.randomU32 === 'function'
      ? options.randomU32
      : createRandomUint32Source();

    // 2^32 内最大的 total 整数倍。只有落在这个区间里的随机数才会被接受。
    const acceptanceLimit = Math.floor(UINT32_RANGE / total) * total;

    const cumulative = new Array(description.weights.length);
    let running = 0;
    for (let i = 0; i < description.weights.length; i += 1) {
      running += description.weights[i];
      cumulative[i] = running;
    }

    function drawIndex() {
      let attempts = 0;

      for (;;) {
        const raw = validateRandomValue(source());

        // 拒绝尾部落差区间。剩余区间长度是 total 的整数倍，
        // 因而 raw % total 在 [0, total) 上严格均匀。
        if (raw < acceptanceLimit) {
          return findCumulativeIndex(cumulative, raw % total);
        }

        attempts += 1;
        // 在合法配置下（总权重 <= 10 亿），单次拒绝概率不足 7%，
        // 这个上限只是为了防止外部注入的坏随机源造成死循环。
        if (attempts > 10000) {
          throw new Error('随机源连续产生拒绝值，无法完成抽样');
        }
      }
    }

    function draw() {
      const index = drawIndex();
      const row = description.rows[index];
      return {
        index: row.index,
        weight: row.weight,
        total: row.total,
        probability: row.probability,
        numerator: row.numerator,
        denominator: row.denominator
      };
    }

    function drawMany(count) {
      validateCount(count);
      const indices = new Array(count);
      for (let i = 0; i < count; i += 1) {
        indices[i] = drawIndex();
      }
      return indices;
    }

    function drawBatch(count) {
      validateCount(count);
      const counts = new Array(description.weights.length).fill(0);
      for (let i = 0; i < count; i += 1) {
        counts[drawIndex()] += 1;
      }
      return counts;
    }

    return {
      totalWeight: total,
      weights: description.weights.slice(),
      probabilities: description.probabilities.slice(),
      rows: description.rows.map(function (row) { return Object.assign({}, row); }),
      drawIndex: drawIndex,
      draw: draw,
      drawMany: drawMany,
      drawBatch: drawBatch
    };
  }

  /* ------------------------------------------------------------------ *
   * 卡方拟合优度检验
   * p 值 = Q(df / 2, statistic / 2)，Q 是正则化上不完全伽马函数。
   * 采用 Numerical Recipes 的级数 / 连分式实现。
   * ------------------------------------------------------------------ */

  const LANCZOS_COF = [
    76.18009172947146,
    -86.50532032941677,
    24.01409824083091,
    -1.231739572450155,
    0.1208650973866179e-2,
    -0.5395239384953e-5
  ];

  function logGamma(x) {
    let y = x;
    let temp = x + 5.5;
    temp -= (x + 0.5) * Math.log(temp);
    let series = 1.000000000190015;

    for (let j = 0; j < 6; j += 1) {
      y += 1;
      series += LANCZOS_COF[j] / y;
    }

    return -temp + Math.log(2.5066282746310005 * series / x);
  }

  function gammaSeries(a, x) {
    let sum = 1 / a;
    let term = sum;
    let ap = a;

    for (let n = 1; n <= 1000; n += 1) {
      ap += 1;
      term *= x / ap;
      sum += term;
      if (Math.abs(term) < Math.abs(sum) * 1e-15) {
        break;
      }
    }

    return sum * Math.exp(-x + a * Math.log(x) - logGamma(a));
  }

  function gammaContinuedFraction(a, x) {
    const FPMIN = 1e-300;
    let b = x + 1 - a;
    let c = 1 / FPMIN;
    let d = 1 / b;
    let h = d;

    for (let i = 1; i <= 1000; i += 1) {
      const an = -i * (i - a);
      b += 2;
      d = an * d + b;
      if (Math.abs(d) < FPMIN) d = FPMIN;
      c = b + an / c;
      if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d;
      const delta = d * c;
      h *= delta;
      if (Math.abs(delta - 1) < 1e-15) {
        break;
      }
    }

    return Math.exp(-x + a * Math.log(x) - logGamma(a)) * h;
  }

  function regularizedGammaQ(a, x) {
    if (x <= 0) return 1;
    if (x < a + 1) {
      return 1 - gammaSeries(a, x);
    }
    return gammaContinuedFraction(a, x);
  }

  function clamp01(value) {
    if (value < 0) return 0;
    if (value > 1) return 1;
    return value;
  }

  /**
   * 卡方分布的上尾概率。df 为自由度，statistic 为卡方统计量。
   */
  function chiSquarePValue(statistic, df) {
    if (!Number.isFinite(statistic) || statistic < 0) {
      throw new RangeError('卡方统计量必须是非负有限数');
    }
    if (!Number.isInteger(df) || df < 0) {
      throw new TypeError('自由度必须是非负整数');
    }
    if (df === 0 || statistic === 0) {
      return 1;
    }
    return clamp01(regularizedGammaQ(df / 2, statistic / 2));
  }

  /**
   * 对观测频数做多项分布卡方拟合优度检验。
   * 零权重奖项不进入自由度；若其观测数不为 0 则报错。
   */
  function chiSquareTest(observedCounts, weights) {
    const description = describeWeights(weights);

    if (!Array.isArray(observedCounts) || observedCounts.length !== description.weights.length) {
      throw new Error('观测次数数组的长度必须与奖项数量一致');
    }

    let totalDraws = 0;
    for (let i = 0; i < observedCounts.length; i += 1) {
      const count = observedCounts[i];
      if (!Number.isInteger(count) || count < 0) {
        throw new Error('观测次数必须是非负整数');
      }
      if (description.weights[i] === 0 && count > 0) {
        throw new Error('零权重奖项不可能被抽中');
      }
      totalDraws += count;
    }

    if (totalDraws <= 0) {
      throw new Error('总观测次数必须大于 0');
    }

    const active = description.rows.filter(function (row) { return row.weight > 0; });
    const expected = active.map(function (row) { return totalDraws * row.probability; });
    const observed = active.map(function (row) { return observedCounts[row.index]; });

    let statistic = 0;
    for (let i = 0; i < active.length; i += 1) {
      const difference = observed[i] - expected[i];
      statistic += (difference * difference) / expected[i];
    }

    const degreesOfFreedom = Math.max(0, active.length - 1);
    const pValue = degreesOfFreedom === 0
      ? 1
      : chiSquarePValue(statistic, degreesOfFreedom);
    const minimumExpected = expected.length === 0 ? 0 : Math.min.apply(null, expected);

    return {
      totalDraws: totalDraws,
      statistic: statistic,
      df: degreesOfFreedom,
      pValue: pValue,
      minimumExpected: minimumExpected,
      validForApproximation: expected.length > 0 && expected.every(function (value) { return value >= 5; })
    };
  }

  return {
    UINT32_RANGE: UINT32_RANGE,
    MAX_TOTAL_WEIGHT: MAX_TOTAL_WEIGHT,
    MAX_BATCH_DRAWS: MAX_BATCH_DRAWS,
    validateWeights: validateWeights,
    describeWeights: describeWeights,
    hasSecureRandom: hasSecureRandom,
    createDrawer: createDrawer,
    chiSquarePValue: chiSquarePValue,
    chiSquareTest: chiSquareTest
  };
}));
