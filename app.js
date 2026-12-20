/* global LotteryCore */
(function () {
  'use strict';

  var Core = window.LotteryCore;

  if (!Core) {
    var showFatal = function () {
      var message = document.createElement('div');
      message.style.cssText =
        'margin:48px auto;max-width:720px;padding:20px 24px;border:1px solid #f0c7bc;' +
        'border-radius:16px;background:#fbe9e4;color:#9e3426;font:14px/1.7 sans-serif;';
      message.textContent = '抽奖核心加载失败，请确认 lottery-core.js 与 index.html 位于同一目录。';
      document.body.appendChild(message);
    };

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', showFatal);
    } else {
      showFatal();
    }
    return;
  }

  var PALETTE = [
    '#e4572e', '#d8a23a', '#2a9d8f', '#3d7ea6', '#7d5ba6', '#d66ba0',
    '#ee8f4e', '#6c8a3d', '#8c6b4f', '#c84c5a', '#367588', '#a8763e',
    '#5b6ee1', '#b05b8a', '#4f8f6b', '#cf7b2e', '#6d7f99', '#b23a48',
    '#3d9a8c', '#8a63c9', '#d08b3c', '#5f7a3e', '#a34f6d', '#2f7f99'
  ];

  var DEFAULT_PRIZES = [
    { name: '一等奖', weightInput: '1', color: '#e4572e', isGrand: true },
    { name: '二等奖', weightInput: '4', color: '#d8a23a', isGrand: false },
    { name: '三等奖', weightInput: '15', color: '#2a9d8f', isGrand: false },
    { name: '幸运奖', weightInput: '30', color: '#3d7ea6', isGrand: false },
    { name: '谢谢参与', weightInput: '50', color: '#7d5ba6', isGrand: false }
  ];

  var MAX_PRIZES = 24;
  var HISTORY_LIMIT = 24;
  var HISTORY_SHOW = 12;
  var SAMPLE_SIZE_DEFAULT = 100000;
  var SPIN_BASE_MS = 3400;
  var TWO_PI = Math.PI * 2;
  var FONT_FAMILY = '"PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';

  var numberFormat = new Intl.NumberFormat('zh-CN');

  function $(id) {
    return document.getElementById(id);
  }

  var els = {
    entropyBadge: $('entropyBadge'),
    entropyText: $('entropyText'),
    installBtn: $('installBtn'),
    statPrizes: $('statPrizes'),
    statWeight: $('statWeight'),
    statDraws: $('statDraws'),
    wheelStage: $('wheelStage'),
    wheelCanvas: $('wheelCanvas'),
    wheelLegend: $('wheelLegend'),
    resultCard: $('resultCard'),
    resultIndex: $('resultIndex'),
    resultSwatch: $('resultSwatch'),
    resultName: $('resultName'),
    resultMeta: $('resultMeta'),
    drawBtn: $('drawBtn'),
    drawBtnLabel: $('drawBtnLabel'),
    tenBtn: $('tenBtn'),
    clearHistoryBtn: $('clearHistoryBtn'),
    historyList: $('historyList'),
    configPanel: $('configPanel'),
    resetBtn: $('resetBtn'),
    totalWeight: $('totalWeight'),
    poolState: $('poolState'),
    configError: $('configError'),
    prizeList: $('prizeList'),
    addPrizeBtn: $('addPrizeBtn'),
    sampleOptions: $('sampleOptions'),
    runVerifyBtn: $('runVerifyBtn'),
    runVerifyLabel: $('runVerifyLabel'),
    verifyProgress: $('verifyProgress'),
    verifyProgressText: $('verifyProgressText'),
    verifyProgressPct: $('verifyProgressPct'),
    verifyProgressBar: $('verifyProgressBar'),
    verifyEmpty: $('verifyEmpty'),
    verifyResults: $('verifyResults'),
    verifySummary: $('verifySummary'),
    summaryPill: $('summaryPill'),
    summaryText: $('summaryText'),
    summaryN: $('summaryN'),
    summaryChi: $('summaryChi'),
    summaryDf: $('summaryDf'),
    summaryP: $('summaryP'),
    verifyMeta: $('verifyMeta'),
    verifyTbody: $('verifyTbody'),
    verifyFootnote: $('verifyFootnote'),
    tenDialog: $('tenDialog'),
    tenCloseBtn: $('tenCloseBtn'),
    tenAgainBtn: $('tenAgainBtn'),
    tenGrid: $('tenGrid'),
    tenCaption: $('tenCaption'),
    grandDialog: $('grandDialog'),
    grandCloseBtn: $('grandCloseBtn'),
    grandKicker: $('grandKicker'),
    grandTitle: $('grandTitle'),
    grandLead: $('grandLead'),
    grandPrizes: $('grandPrizes'),
    toast: $('toast')
  };

  var state = {
    prizes: createDefaultPrizes(),
    model: null,
    history: [],
    totalDraws: 0,
    spinning: false,
    verifying: false,
    rotation: 0,
    sampleSize: SAMPLE_SIZE_DEFAULT,
    toastTimer: 0,
    installPrompt: null
  };

  var resizeFrame = 0;

  /* ------------------------------------------------------------------ *
   * 基础工具
   * ------------------------------------------------------------------ */

  function createDefaultPrizes() {
    return DEFAULT_PRIZES.map(function (prize) {
      return {
        name: prize.name,
        weightInput: prize.weightInput,
        color: prize.color,
        isGrand: Boolean(prize.isGrand)
      };
    });
  }

  function formatInteger(value) {
    return numberFormat.format(value);
  }

  function formatPercent(probability) {
    if (!Number.isFinite(probability)) {
      return '—';
    }

    var percent = probability * 100;
    if (percent === 0) {
      return '0%';
    }
    if (percent >= 0.0001) {
      return Number(percent.toFixed(4)).toString() + '%';
    }
    return Number(percent.toPrecision(4)).toString() + '%';
  }

  function formatExpected(value) {
    if (Number.isInteger(value)) {
      return formatInteger(value);
    }
    if (value >= 1) {
      return value.toLocaleString('zh-CN', { maximumFractionDigits: 1 });
    }
    if (value >= 0.001) {
      return value.toLocaleString('zh-CN', { maximumFractionDigits: 3 });
    }
    return value.toExponential(2);
  }

  function formatSignedPoints(points) {
    var value = Math.abs(points) < 0.00005 ? 0 : points;
    var sign = value > 0 ? '+' : '';
    return sign + value.toFixed(4);
  }

  function formatPValue(value) {
    if (!Number.isFinite(value)) {
      return '—';
    }
    if (value < 0.0001) {
      return value.toExponential(2);
    }
    return value.toFixed(4);
  }

  function formatDuration(milliseconds) {
    return (milliseconds / 1000).toFixed(2) + ' s';
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, function (character) {
      return {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
      }[character];
    });
  }

  function prefersReducedMotion() {
    return Boolean(
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  }

  function yieldToMain() {
    return new Promise(function (resolve) {
      window.setTimeout(resolve, 0);
    });
  }

  function isBusy() {
    return state.spinning || state.verifying;
  }

  function parseWeightInput(raw) {
    var text = String(raw).trim();
    if (!/^\d+$/.test(text)) {
      return null;
    }

    var value = Number(text);
    if (!Number.isSafeInteger(value) || value > Core.MAX_TOTAL_WEIGHT) {
      return null;
    }
    return value;
  }

  function getModel() {
    var prizes = state.prizes.map(function (prize, index) {
      return {
        index: index,
        name: prize.name.trim() || '未命名奖项',
        rawName: prize.name,
        weight: parseWeightInput(prize.weightInput),
        weightInput: prize.weightInput,
        color: prize.color,
        isGrand: Boolean(prize.isGrand)
      };
    });

    for (var i = 0; i < prizes.length; i += 1) {
      if (!Number.isInteger(prizes[i].weight)) {
        return {
          valid: false,
          prizes: prizes,
          error: '第 ' + (i + 1) + ' 个奖项的权重必须是 0 到 10 亿之间的整数。'
        };
      }
    }

    var description;
    try {
      description = Core.describeWeights(prizes.map(function (prize) {
        return prize.weight;
      }));
    } catch (error) {
      return {
        valid: false,
        prizes: prizes,
        error: error && error.message ? error.message : '奖池配置无效'
      };
    }

    var merged = prizes.map(function (prize, index) {
      return Object.assign({}, prize, description.rows[index]);
    });

    return {
      valid: true,
      prizes: merged,
      weights: prizes.map(function (prize) { return prize.weight; }),
      description: description
    };
  }

  function pickColor() {
    var used = {};
    state.prizes.forEach(function (prize) {
      used[prize.color] = true;
    });

    for (var i = 0; i < PALETTE.length; i += 1) {
      if (!used[PALETTE[i]]) {
        return PALETTE[i];
      }
    }
    return PALETTE[state.prizes.length % PALETTE.length];
  }

  function hexToRgb(hex) {
    var match = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(String(hex));
    if (!match) {
      return null;
    }
    return [
      parseInt(match[1], 16),
      parseInt(match[2], 16),
      parseInt(match[3], 16)
    ];
  }

  function contrastText(hex) {
    var rgb = hexToRgb(hex);
    if (!rgb) {
      return '#ffffff';
    }

    var channels = rgb.map(function (channel) {
      var value = channel / 255;
      return value <= 0.03928
        ? value / 12.92
        : Math.pow((value + 0.055) / 1.055, 2.4);
    });
    var luminance = 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
    return luminance > 0.56 ? '#111827' : '#ffffff';
  }

  function fitCanvasText(ctx, text, maxWidth, fontSize, fontWeight) {
    var size = fontSize;

    function setFont(currentSize) {
      ctx.font = fontWeight + ' ' + currentSize + 'px ' + FONT_FAMILY;
    }

    setFont(size);
    if (ctx.measureText(text).width <= maxWidth) {
      return text;
    }

    while (size > 10) {
      size -= 1;
      setFont(size);
      if (ctx.measureText(text).width <= maxWidth) {
        return text;
      }
    }

    var characters = Array.from(text);
    while (characters.length > 1) {
      characters.pop();
      var candidate = characters.join('') + '…';
      if (ctx.measureText(candidate).width <= maxWidth) {
        return candidate;
      }
    }
    return '…';
  }

  /* ------------------------------------------------------------------ *
   * 提示与随机源标识
   * ------------------------------------------------------------------ */

  function showToast(message, duration) {
    els.toast.textContent = message;
    els.toast.classList.add('is-visible');
    window.clearTimeout(state.toastTimer);
    state.toastTimer = window.setTimeout(function () {
      els.toast.classList.remove('is-visible');
    }, duration || 2600);
  }

  function updateEntropyBadge() {
    if (Core.hasSecureRandom()) {
      els.entropyText.textContent = 'Web Crypto · 无偏抽样';
      els.entropyBadge.classList.remove('is-warning');
      els.entropyBadge.title = '使用浏览器加密级随机源，并用拒绝采样去除取模偏差。';
    } else {
      els.entropyText.textContent = 'Math.random 回退 · 拒绝采样';
      els.entropyBadge.classList.add('is-warning');
      els.entropyBadge.title = '当前环境不支持 crypto.getRandomValues，已回退到 Math.random；抽样仍使用拒绝采样。';
    }
  }

  function isStandalone() {
    return Boolean(
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      window.navigator.standalone === true
    );
  }

  async function promptInstall() {
    var promptEvent = state.installPrompt;
    if (!promptEvent) {
      return;
    }

    state.installPrompt = null;
    els.installBtn.hidden = true;

    try {
      promptEvent.prompt();
      var choice = await promptEvent.userChoice;
      if (choice && choice.outcome === 'accepted') {
        showToast('正在安装到手机主屏幕…');
      } else {
        showToast('已取消安装，可稍后从浏览器菜单重新安装');
      }
    } catch (error) {
      showToast('请使用浏览器菜单中的“安装应用”或“添加到主屏幕”');
    }
  }

  function setupInstallPrompt() {
    if (isStandalone()) {
      els.installBtn.hidden = true;
      return;
    }

    window.addEventListener('beforeinstallprompt', function (event) {
      event.preventDefault();
      state.installPrompt = event;
      els.installBtn.hidden = false;
    });

    window.addEventListener('appinstalled', function () {
      state.installPrompt = null;
      els.installBtn.hidden = true;
      showToast('已安装到手机主屏幕');
    });

    els.installBtn.addEventListener('click', promptInstall);
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator) || !window.isSecureContext) {
      return;
    }

    if (window.location.protocol !== 'https:' && window.location.protocol !== 'http:') {
      return;
    }

    function register() {
      navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(function (error) {
        if (window.console && typeof window.console.warn === 'function') {
          window.console.warn('Service Worker 注册失败：', error);
        }
      });
    }

    if (document.readyState === 'complete') {
      register();
    } else {
      window.addEventListener('load', register, { once: true });
    }
  }

  /* ------------------------------------------------------------------ *
   * 奖池配置与概率显示
   * ------------------------------------------------------------------ */

  function renderPrizeRows() {
    els.prizeList.innerHTML = state.prizes.map(function (prize, index) {
      var grand = Boolean(prize.isGrand);
      var grandLabel = grand
        ? '取消第 ' + (index + 1) + ' 个奖项的大奖标记'
        : '将第 ' + (index + 1) + ' 个奖项设为大奖';
      var grandTitle = grand
        ? '已设为大奖，点击取消'
        : '设为大奖（抽中时弹出祝贺窗口）';

      return (
        '<li class="prize-row" data-index="' + index + '" style="--row-color:' + prize.color + '">' +
          '<div class="prize-row-main">' +
            '<span class="prize-swatch" aria-hidden="true"></span>' +
            '<button class="grand-toggle' + (grand ? ' is-active' : '') + '" type="button" ' +
              'aria-pressed="' + grand + '" aria-label="' + grandLabel + '" title="' + grandTitle + '">★</button>' +
            '<input class="prize-name" data-field="name" type="text" maxlength="24" ' +
              'value="' + escapeHtml(prize.name) + '" placeholder="奖项名称" ' +
              'aria-label="第 ' + (index + 1) + ' 个奖项名称" autocomplete="off" spellcheck="false">' +
            '<label class="weight-control">' +
              '<span class="weight-label">权重</span>' +
              '<input class="prize-weight" data-field="weight" type="number" inputmode="numeric" ' +
                'min="0" step="1" value="' + escapeHtml(prize.weightInput) + '" ' +
                'aria-label="第 ' + (index + 1) + ' 个奖项权重">' +
            '</label>' +
            '<button class="icon-btn remove-prize" type="button" ' +
              'aria-label="删除第 ' + (index + 1) + ' 个奖项" title="删除奖项" ' +
              (state.prizes.length <= 1 ? 'disabled' : '') + '>×</button>' +
          '</div>' +
          '<div class="prize-row-meta">' +
            '<div class="prob-track" aria-hidden="true"><span class="prob-fill"></span></div>' +
            '<span class="prize-fraction">—</span>' +
            '<span class="prize-prob">—</span>' +
          '</div>' +
        '</li>'
      );
    }).join('');
  }

  function updateRowDisplays(model) {
    var rows = els.prizeList.querySelectorAll('.prize-row');

    rows.forEach(function (row, index) {
      var probability = row.querySelector('.prize-prob');
      var fraction = row.querySelector('.prize-fraction');
      var fill = row.querySelector('.prob-fill');

      if (model.valid) {
        var info = model.description.rows[index];
        probability.textContent = formatPercent(info.probability);
        fraction.textContent = formatInteger(info.numerator) + ' / ' + formatInteger(info.denominator);
        fill.style.width = (info.probability * 100).toFixed(4) + '%';
        row.title = '权重 ' + formatInteger(info.weight) + ' ÷ 总权重 ' + formatInteger(info.total);
      } else {
        probability.textContent = '—';
        fraction.textContent = '—';
        fill.style.width = '0%';
        row.removeAttribute('title');
      }
    });
  }

  function updatePoolDisplay(model) {
    if (model.valid) {
      els.totalWeight.textContent = formatInteger(model.description.totalWeight);
      els.statWeight.textContent = formatInteger(model.description.totalWeight);
      els.poolState.textContent = '已归一化';
      els.poolState.classList.remove('is-error');
      els.configError.hidden = true;
      els.configError.textContent = '';
    } else {
      els.totalWeight.textContent = '—';
      els.statWeight.textContent = '—';
      els.poolState.textContent = '待修正';
      els.poolState.classList.add('is-error');
      els.configError.textContent = model.error;
      els.configError.hidden = false;
    }

    updateRowDisplays(model);
    els.statPrizes.textContent = formatInteger(state.prizes.length);
    els.statDraws.textContent = formatInteger(state.totalDraws);
  }

  function renderWheelLegend(model) {
    if (!model.valid) {
      els.wheelLegend.innerHTML = '<span class="legend-empty">修正配置后显示概率分布</span>';
      return;
    }

    els.wheelLegend.innerHTML = model.description.rows.map(function (row, index) {
      var prize = model.prizes[index];
      return (
        '<span class="legend-item" title="' +
          formatInteger(row.weight) + ' / ' + formatInteger(row.total) +
          ' = ' + escapeHtml(formatPercent(row.probability)) + '">' +
          '<i style="background:' + prize.color + '" aria-hidden="true"></i>' +
          '<span class="legend-name">' + escapeHtml(prize.name) + '</span>' +
          '<strong>' + escapeHtml(formatPercent(row.probability)) + '</strong>' +
        '</span>'
      );
    }).join('');
  }

  function handlePoolChange() {
    state.model = getModel();
    updatePoolDisplay(state.model);
    renderWheelLegend(state.model);
    drawWheel(state.model);
    invalidateVerification();
    syncInteractionState();
  }

  /* ------------------------------------------------------------------ *
   * 转盘绘制
   * ------------------------------------------------------------------ */

  function drawWheel(model) {
    if (!model || !model.description) {
      model = state.model;
    }

    var canvas = els.wheelCanvas;
    var size = Math.floor(els.wheelStage.getBoundingClientRect().width);
    if (!model || size < 10) {
      return;
    }

    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var pixelSize = Math.max(1, Math.round(size * dpr));

    if (canvas.width !== pixelSize || canvas.height !== pixelSize) {
      canvas.width = pixelSize;
      canvas.height = pixelSize;
    }

    var ctx = canvas.getContext('2d');
    if (!ctx) {
      return;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);

    var center = size / 2;
    var radius = center - 3;

    ctx.save();
    ctx.translate(center, center);

    if (!model.valid) {
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, TWO_PI);
      ctx.fillStyle = '#12172b';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#f3c665';
      ctx.font = '700 ' + Math.max(14, Math.round(size * 0.04)) + 'px ' + FONT_FAMILY;
      ctx.fillText('奖池待配置', 0, -8);
      ctx.fillStyle = 'rgba(245, 238, 224, 0.52)';
      ctx.font = '500 ' + Math.max(10, Math.round(size * 0.026)) + 'px ' + FONT_FAMILY;
      ctx.fillText('修正权重后自动更新', 0, 18);
      ctx.restore();
      return;
    }

    var rows = model.description.rows;
    var total = model.description.totalWeight;
    var fontSize = Math.max(11, Math.min(17, radius * 0.075));
    var labelRadius = radius * 0.62;

    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, TWO_PI);
    ctx.fillStyle = '#101425';
    ctx.fill();

    /* 按权重比例绘制扇区，从正上方开始顺时针排列。 */
    var prefix = 0;
    for (var i = 0; i < rows.length; i += 1) {
      var row = rows[i];
      if (row.weight === 0) {
        continue;
      }

      var startAngle = -Math.PI / 2 + (prefix / total) * TWO_PI;
      var endAngle = -Math.PI / 2 + ((prefix + row.weight) / total) * TWO_PI;
      var color = model.prizes[i].color;

      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, radius, startAngle, endAngle);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();

      ctx.lineWidth = Math.max(0.8, size * 0.0022);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.stroke();

      prefix += row.weight;
    }

    /* 轻微的内阴影，让转盘看起来有实体边缘。 */
    var shading = ctx.createRadialGradient(0, 0, radius * 0.08, 0, 0, radius);
    shading.addColorStop(0, 'rgba(255, 255, 255, 0.08)');
    shading.addColorStop(0.65, 'rgba(0, 0, 0, 0)');
    shading.addColorStop(1, 'rgba(0, 0, 0, 0.25)');
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, TWO_PI);
    ctx.fillStyle = shading;
    ctx.fill();

    /* 只给足够宽的扇区画标签；小概率奖项在下方图例和配置区里查看。 */
    prefix = 0;
    for (var j = 0; j < rows.length; j += 1) {
      var labelRow = rows[j];
      var angle = (labelRow.weight / total) * TWO_PI;

      if (labelRow.weight > 0 && angle * labelRadius >= fontSize * 1.5) {
        var centerAngle = -Math.PI / 2 + ((prefix + labelRow.weight / 2) / total) * TWO_PI;
        var label = fitCanvasText(ctx, model.prizes[j].name, radius * 0.5, fontSize, '700');
        var flip = Math.cos(centerAngle) < 0;

        ctx.save();
        ctx.rotate(flip ? centerAngle + Math.PI : centerAngle);
        ctx.textBaseline = 'middle';
        ctx.textAlign = flip ? 'right' : 'left';
        ctx.fillStyle = contrastText(model.prizes[j].color);
        ctx.shadowColor = 'rgba(0, 0, 0, 0.24)';
        ctx.shadowBlur = 2;
        ctx.fillText(label, flip ? -radius * 0.34 : radius * 0.34, 0, radius * 0.5);
        ctx.restore();
      }

      prefix += labelRow.weight;
    }

    /* 中心底座，由 HTML 按钮覆盖。 */
    ctx.beginPath();
    ctx.arc(0, 0, radius * 0.245, 0, TWO_PI);
    ctx.fillStyle = '#101425';
    ctx.fill();

    ctx.restore();
  }

  function scheduleWheelRedraw() {
    if (resizeFrame) {
      return;
    }
    resizeFrame = window.requestAnimationFrame(function () {
      resizeFrame = 0;
      drawWheel(state.model);
    });
  }

  /* ------------------------------------------------------------------ *
   * 交互状态
   * ------------------------------------------------------------------ */

  function syncInteractionState() {
    var model = state.model;
    var valid = Boolean(model && model.valid);
    var locked = state.spinning || state.verifying;
    var unavailable = !valid || locked;

    els.drawBtn.disabled = unavailable;
    els.tenBtn.disabled = unavailable;
    els.wheelStage.setAttribute('aria-disabled', String(unavailable));
    els.wheelStage.setAttribute('aria-label', state.spinning ? '正在抽取' : '点击抽取一次');
    els.wheelStage.classList.toggle('is-disabled', !valid);
    els.wheelStage.classList.toggle('is-busy', valid && locked);

    els.prizeList.querySelectorAll('input').forEach(function (input) {
      input.disabled = locked;
    });
    els.prizeList.querySelectorAll('.remove-prize').forEach(function (button) {
      button.disabled = locked || state.prizes.length <= 1;
    });
    els.prizeList.querySelectorAll('.grand-toggle').forEach(function (button) {
      button.disabled = locked;
    });

    els.addPrizeBtn.disabled = locked || state.prizes.length >= MAX_PRIZES;
    els.resetBtn.disabled = locked;
    els.clearHistoryBtn.disabled = locked || state.history.length === 0;
    els.runVerifyBtn.disabled = !valid || state.verifying;
    els.configPanel.classList.toggle('is-locked', locked);

    els.sampleOptions.querySelectorAll('.sample-btn').forEach(function (button) {
      var active = Number(button.dataset.sample) === state.sampleSize;
      button.disabled = state.verifying;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });

    els.drawBtnLabel.textContent = state.spinning ? '转动中…' : '抽一次';
    els.runVerifyLabel.textContent = state.verifying ? '验证中…' : '运行验证';
  }

  /* ------------------------------------------------------------------ *
   * 抽奖结果与历史
   * ------------------------------------------------------------------ */

  function renderHistory() {
    if (!state.history.length) {
      els.historyList.innerHTML = '<span class="history-empty">尚无记录</span>';
      return;
    }

    var visible = state.history.slice(-HISTORY_SHOW).reverse();
    var overflow = state.history.length - visible.length;
    var html = visible.map(function (item) {
      var title = (item.isGrand ? '大奖 · ' : '') +
        '概率 ' + formatPercent(item.probability) + ' · 权重 ' + formatInteger(item.weight);
      return (
        '<span class="history-chip' + (item.isGrand ? ' is-grand' : '') + '" style="--chip-color:' + item.color + '" title="' +
          escapeHtml(title) +
        '">' + escapeHtml(item.name) + '</span>'
      );
    }).join('');

    if (overflow > 0) {
      html += '<span class="history-more">+' + overflow + '</span>';
    }

    els.historyList.innerHTML = html;
  }

  function recordResults(results, mode) {
    var now = Date.now();

    results.forEach(function (result) {
      state.history.push({
        name: result.name,
        color: result.color,
        probability: result.probability,
        weight: result.weight,
        numerator: result.numerator,
        denominator: result.denominator,
        isGrand: Boolean(result.isGrand),
        mode: mode,
        at: now
      });
    });

    if (state.history.length > HISTORY_LIMIT) {
      state.history.splice(0, state.history.length - HISTORY_LIMIT);
    }

    state.totalDraws += results.length;
    renderHistory();
    els.statDraws.textContent = formatInteger(state.totalDraws);
    syncInteractionState();
  }

  function resetResultCard() {
    els.resultCard.classList.remove('is-spinning', 'reveal', 'is-grand');
    els.resultCard.style.removeProperty('--result-color');
    els.resultSwatch.style.background = 'transparent';
    els.resultName.textContent = '等待抽取';
    els.resultIndex.textContent = '—';
    els.resultMeta.textContent = '点击转盘或「抽一次」开始';
  }

  function showSingleResult(prize) {
    els.resultCard.classList.remove('is-spinning');
    els.resultCard.classList.toggle('is-grand', Boolean(prize.isGrand));
    els.resultCard.style.setProperty('--result-color', prize.color);
    els.resultSwatch.style.background = prize.color;
    els.resultName.textContent = prize.name;
    els.resultIndex.textContent =
      (prize.isGrand ? '★ 大奖 · ' : '') + '第 ' + formatInteger(state.totalDraws + 1) + ' 次';
    els.resultMeta.textContent =
      '概率 ' + formatPercent(prize.probability) +
      ' · 权重 ' + formatInteger(prize.weight) + ' / ' + formatInteger(prize.total);

    els.resultCard.classList.remove('reveal');
    void els.resultCard.offsetWidth;
    els.resultCard.classList.add('reveal');
  }

  function spinWheelTo(index, model) {
    var rows = model.description.rows;
    var total = model.description.totalWeight;
    var prefix = 0;

    for (var i = 0; i < index; i += 1) {
      prefix += rows[i].weight;
    }

    var segmentAngle = (rows[index].weight / total) * TWO_PI;
    var segmentStart = -Math.PI / 2 + (prefix / total) * TWO_PI;
    var segmentCenter = segmentStart + segmentAngle / 2;

    /* 落点随机偏移只用于让每次停下的指针位置略有不同，不参与抽奖结果。 */
    var jitter = (Math.random() * 2 - 1) * segmentAngle * 0.28;
    var targetAngle = segmentCenter + jitter;
    var desiredRotation = -Math.PI / 2 - targetAngle;
    var currentRotation = state.rotation;
    var delta = (desiredRotation - currentRotation) % TWO_PI;
    if (delta < 0) {
      delta += TWO_PI;
    }

    var reducedMotion = prefersReducedMotion();
    var turns = reducedMotion ? 0 : 5 + Math.floor(Math.random() * 3);
    var finalRotation = currentRotation + turns * TWO_PI + delta;
    var duration = reducedMotion ? 0 : SPIN_BASE_MS + Math.floor(Math.random() * 500);
    var canvas = els.wheelCanvas;

    if (duration === 0) {
      canvas.style.transition = 'none';
      canvas.style.transform = 'rotate(' + finalRotation + 'rad)';
      state.rotation = finalRotation;
      return Promise.resolve();
    }

    return new Promise(function (resolve) {
      var settled = false;

      function finish() {
        if (settled) {
          return;
        }
        settled = true;
        canvas.removeEventListener('transitionend', onTransitionEnd);
        canvas.style.transition = 'none';
        state.rotation = finalRotation;
        resolve();
      }

      function onTransitionEnd(event) {
        if (event.target === canvas && event.propertyName === 'transform') {
          finish();
        }
      }

      canvas.addEventListener('transitionend', onTransitionEnd);
      canvas.style.transition = 'none';
      canvas.style.transform = 'rotate(' + currentRotation + 'rad)';
      void canvas.offsetWidth;
      canvas.style.transition =
        'transform ' + duration + 'ms cubic-bezier(0.12, 0.68, 0.12, 1)';
      canvas.style.transform = 'rotate(' + finalRotation + 'rad)';

      window.setTimeout(finish, duration + 240);
    });
  }

  async function drawOnce() {
    if (isBusy()) {
      return;
    }

    var model = getModel();
    if (!model.valid) {
      handlePoolChange();
      showToast(model.error || '请先修正奖池配置');
      return;
    }

    var result;
    try {
      var drawer = Core.createDrawer(model.weights);
      result = model.prizes[drawer.drawIndex()];
    } catch (error) {
      showToast(error && error.message ? error.message : '无法生成随机数');
      return;
    }

    state.spinning = true;
    els.resultCard.classList.remove('reveal', 'is-grand');
    els.resultCard.classList.add('is-spinning');
    els.resultCard.style.removeProperty('--result-color');
    els.resultSwatch.style.background = 'transparent';
    els.resultName.textContent = '转动中…';
    els.resultIndex.textContent = '抽奖中';
    els.resultMeta.textContent = '正在转向本次结果';
    syncInteractionState();

    try {
      await spinWheelTo(result.index, model);
      showSingleResult(result);
      recordResults([result], 'single');

      if (result.isGrand) {
        showGrandDialog([{ prize: result, order: 1 }], 'single');
      }
    } catch (error) {
      showToast(error && error.message ? error.message : '抽奖失败');
      els.resultCard.classList.remove('is-spinning');
      els.resultName.textContent = '抽取失败';
      els.resultIndex.textContent = '—';
      els.resultMeta.textContent = '请重试';
    } finally {
      state.spinning = false;
      syncInteractionState();
    }
  }

  function setTenDialogOpen(open) {
    if (!els.tenDialog) {
      return;
    }

    if (open) {
      if (typeof els.tenDialog.showModal === 'function') {
        if (!els.tenDialog.open) {
          els.tenDialog.showModal();
        }
      } else {
        els.tenDialog.setAttribute('open', '');
      }
    } else if (typeof els.tenDialog.close === 'function') {
      if (els.tenDialog.open) {
        els.tenDialog.close();
      }
    } else {
      els.tenDialog.removeAttribute('open');
    }
  }

  function setGrandDialogOpen(open) {
    if (!els.grandDialog) {
      return;
    }

    if (open) {
      if (typeof els.grandDialog.showModal === 'function') {
        if (!els.grandDialog.open) {
          try {
            els.grandDialog.showModal();
          } catch (error) {
            els.grandDialog.setAttribute('open', '');
          }
        }
      } else {
        els.grandDialog.setAttribute('open', '');
      }
    } else if (typeof els.grandDialog.close === 'function') {
      if (els.grandDialog.open) {
        els.grandDialog.close();
      }
    } else {
      els.grandDialog.removeAttribute('open');
    }
  }

  function renderGrandPrizes(entries, mode) {
    els.grandPrizes.replaceChildren();

    entries.forEach(function (entry) {
      var prize = entry.prize;
      var item = document.createElement('div');
      item.className = 'grand-prize';
      item.style.setProperty('--prize-color', prize.color);

      var dot = document.createElement('span');
      dot.className = 'grand-prize-dot';
      dot.setAttribute('aria-hidden', 'true');

      var text = document.createElement('div');
      text.className = 'grand-prize-text';

      var name = document.createElement('strong');
      name.className = 'grand-prize-name';
      name.textContent = prize.name;

      var meta = document.createElement('span');
      meta.className = 'grand-prize-meta';
      meta.textContent = mode === 'ten'
        ? '第 ' + entry.order + ' 抽 · 概率 ' + formatPercent(prize.probability)
        : '概率 ' + formatPercent(prize.probability) +
          ' · 权重 ' + formatInteger(prize.weight) + ' / ' + formatInteger(prize.total);

      text.append(name, meta);
      item.append(dot, text);
      els.grandPrizes.appendChild(item);
    });
  }

  function showGrandDialog(entries, mode) {
    if (!els.grandDialog || !entries || !entries.length) {
      return;
    }

    var isTen = mode === 'ten';
    els.grandDialog.classList.toggle('is-ten', isTen);
    els.grandKicker.textContent = isTen ? 'JACKPOT IN TEN' : 'GRAND PRIZE';
    els.grandTitle.textContent = isTen ? '十连喜提大奖！' : '恭喜中大奖！';
    els.grandLead.textContent = isTen
      ? '本次 10 次抽取命中 ' + entries.length + ' 个大奖'
      : '你抽中了';
    renderGrandPrizes(entries, isTen ? 'ten' : 'single');
    setGrandDialogOpen(true);
  }

  function renderTenResults(results) {
    els.tenGrid.replaceChildren();

    results.forEach(function (prize, index) {
      var item = document.createElement('div');
      item.className = 'ten-item' + (prize.isGrand ? ' is-grand' : '');
      item.style.setProperty('--item-color', prize.color);
      item.style.setProperty('--item-index', String(index));

      var number = document.createElement('span');
      number.className = 'ten-index';
      number.textContent = String(index + 1).padStart(2, '0');

      var dot = document.createElement('span');
      dot.className = 'ten-dot';
      dot.setAttribute('aria-hidden', 'true');

      var name = document.createElement('strong');
      name.className = 'ten-name';
      name.textContent = prize.name;

      var probability = document.createElement('span');
      probability.className = 'ten-prob';
      probability.textContent = formatPercent(prize.probability);

      item.append(number, dot, name, probability);
      els.tenGrid.appendChild(item);
    });

    els.tenCaption.textContent =
      '10 次独立抽取 · 当前累计 ' + formatInteger(state.totalDraws) + ' 次';
  }

  function drawTen() {
    if (isBusy()) {
      return;
    }

    var model = getModel();
    if (!model.valid) {
      handlePoolChange();
      showToast(model.error || '请先修正奖池配置');
      return;
    }

    var results;
    try {
      var drawer = Core.createDrawer(model.weights);
      results = drawer.drawMany(10).map(function (index) {
        return model.prizes[index];
      });
    } catch (error) {
      showToast(error && error.message ? error.message : '无法生成随机数');
      return;
    }

    recordResults(results, 'ten');
    renderTenResults(results);
    setTenDialogOpen(true);

    if (els.tenDialog.open && els.tenDialog.querySelector) {
      var card = els.tenDialog.querySelector('.dialog-card');
      if (card) {
        card.scrollTop = 0;
      }
    }

    var grandEntries = [];
    results.forEach(function (prize, index) {
      if (prize.isGrand) {
        grandEntries.push({ prize: prize, order: index + 1 });
      }
    });

    if (grandEntries.length) {
      showGrandDialog(grandEntries, 'ten');
    }
  }

  /* ------------------------------------------------------------------ *
   * 概率验证实验室
   * ------------------------------------------------------------------ */

  function invalidateVerification() {
    if (state.verifying) {
      return;
    }

    els.verifyResults.hidden = true;
    els.verifyEmpty.hidden = false;
    els.verifyProgress.hidden = true;
    els.verifySummary.className = 'verify-summary';
    els.summaryPill.textContent = '等待运行';
    els.summaryText.textContent = '';
    els.summaryN.textContent = '—';
    els.summaryChi.textContent = '—';
    els.summaryDf.textContent = '—';
    els.summaryP.textContent = '—';
    els.verifyMeta.textContent = '';
    els.verifyFootnote.textContent = '';
    els.verifyTbody.replaceChildren();
  }

  function setVerifyProgress(done, total) {
    var percent = Math.max(0, Math.min(100, Math.round((done / total) * 100)));
    els.verifyProgressText.textContent =
      '正在模拟 ' + formatInteger(done) + ' / ' + formatInteger(total) + ' 次';
    els.verifyProgressPct.textContent = percent + '%';
    els.verifyProgressBar.style.width = percent + '%';
  }

  function renderVerification(run) {
    var test = run.test;
    var statusClass = 'is-pass';
    var pill = '未发现显著差异';
    var text;

    if (test.df === 0) {
      pill = '单一奖项';
      text = '奖池只有一个正权重奖项，抽取结果恒为 100%，χ² 分布检验不适用。';
    } else if (!test.validForApproximation) {
      statusClass = 'is-warn';
      pill = '近似仅供参考';
      text = '至少一个奖项的期望次数低于 5，χ² 近似可能不可靠；建议增大样本量或调整奖池。';
    } else if (test.pValue < 0.05) {
      statusClass = 'is-fail';
      pill = '未通过 95% 检验';
      text =
        'p = ' + formatPValue(test.pValue) +
        ' < 0.05，当前样本与理论分布存在显著差异。小概率波动仍可能发生，建议再运行一次确认。';
    } else {
      text =
        'p = ' + formatPValue(test.pValue) +
        ' ≥ 0.05，当前样本不足以认为实际分布偏离理论分布。';
    }

    els.verifySummary.className = 'verify-summary ' + statusClass;
    els.summaryPill.textContent = pill;
    els.summaryText.textContent = text;
    els.summaryN.textContent = formatInteger(run.n);
    els.summaryChi.textContent = test.statistic.toFixed(2);
    els.summaryDf.textContent = formatInteger(test.df);
    els.summaryP.textContent = formatPValue(test.pValue);
    els.verifyMeta.textContent =
      '本次模拟 ' + formatInteger(run.n) + ' 次 · 耗时 ' + formatDuration(run.elapsed) +
      ' · 使用运行时的当前奖池快照';
    els.verifyFootnote.textContent =
      'χ² 拟合优度检验基于多项分布；期望次数 ≥ 5 时近似较可靠。' +
      'p < 0.05 仅表示在 5% 显著性水平下拒绝“无偏差”假设，并不等同于随机源一定有错。';

    els.verifyTbody.replaceChildren();

    run.prizes.forEach(function (prize, index) {
      var expected = run.n * prize.probability;
      var observed = run.counts[index];
      var observedProbability = observed / run.n;
      var differencePoints = (observedProbability - prize.probability) * 100;

      var row = document.createElement('tr');

      var prizeCell = document.createElement('td');
      var prizeWrap = document.createElement('div');
      prizeWrap.className = 'table-prize';

      var dot = document.createElement('i');
      dot.className = 'table-dot';
      dot.style.background = prize.color;
      dot.setAttribute('aria-hidden', 'true');

      var prizeText = document.createElement('div');
      prizeText.className = 'table-prize-text';

      var name = document.createElement('strong');
      name.textContent = prize.name;

      var fraction = document.createElement('span');
      fraction.textContent =
        '权重 ' + formatInteger(prize.weight) + ' / ' + formatInteger(prize.total);

      prizeText.append(name, fraction);
      prizeWrap.append(dot, prizeText);
      prizeCell.appendChild(prizeWrap);
      row.appendChild(prizeCell);

      function addCell(content, className) {
        var cell = document.createElement('td');
        cell.textContent = content;
        if (className) {
          cell.className = className;
        }
        row.appendChild(cell);
      }

      addCell(formatPercent(prize.probability));
      addCell(formatExpected(expected));
      addCell(formatInteger(observed));
      addCell(formatPercent(observedProbability));
      addCell(formatSignedPoints(differencePoints), 'diff-value');

      els.verifyTbody.appendChild(row);
    });
  }

  async function runVerification() {
    if (isBusy()) {
      return;
    }

    var model = getModel();
    if (!model.valid) {
      handlePoolChange();
      showToast(model.error || '请先修正奖池配置');
      return;
    }

    var total = state.sampleSize;
    var chunkSize = Math.max(1000, Math.ceil(total / 12));
    var counts = new Array(model.weights.length).fill(0);
    var startedAt = performance.now();
    var done = 0;

    state.verifying = true;
    els.verifyResults.hidden = true;
    els.verifyEmpty.hidden = true;
    els.verifyProgress.hidden = false;
    setVerifyProgress(0, total);
    syncInteractionState();

    try {
      var drawer = Core.createDrawer(model.weights);

      while (done < total) {
        var step = Math.min(chunkSize, total - done);
        var batchCounts = drawer.drawBatch(step);

        for (var i = 0; i < counts.length; i += 1) {
          counts[i] += batchCounts[i];
        }

        done += step;
        setVerifyProgress(done, total);
        await yieldToMain();
      }

      var elapsed = performance.now() - startedAt;
      var test = Core.chiSquareTest(counts, model.weights);

      renderVerification({
        n: total,
        elapsed: elapsed,
        counts: counts,
        test: test,
        prizes: model.prizes.slice()
      });

      els.verifyProgress.hidden = true;
      els.verifyEmpty.hidden = true;
      els.verifyResults.hidden = false;
    } catch (error) {
      els.verifyProgress.hidden = true;
      els.verifyResults.hidden = true;
      els.verifyEmpty.hidden = false;
      showToast(error && error.message ? error.message : '验证失败', 3600);
    } finally {
      state.verifying = false;
      syncInteractionState();
    }
  }

  /* ------------------------------------------------------------------ *
   * 奖池编辑与事件
   * ------------------------------------------------------------------ */

  function onPrizeInput(event) {
    var target = event.target;
    if (!target || !target.dataset || !target.dataset.field) {
      return;
    }

    var row = target.closest('.prize-row');
    if (!row) {
      return;
    }

    var index = Number(row.dataset.index);
    var prize = state.prizes[index];
    if (!prize) {
      return;
    }

    if (target.dataset.field === 'name') {
      prize.name = target.value;
    } else if (target.dataset.field === 'weight') {
      prize.weightInput = target.value;
    }

    handlePoolChange();
  }

  function onPrizeFocusOut(event) {
    var target = event.target;
    if (!target || !target.classList || !target.classList.contains('prize-name')) {
      return;
    }

    var row = target.closest('.prize-row');
    if (!row) {
      return;
    }

    var index = Number(row.dataset.index);
    var prize = state.prizes[index];
    if (!prize) {
      return;
    }

    if (!prize.name.trim()) {
      prize.name = '未命名奖项';
      target.value = prize.name;
      handlePoolChange();
    }
  }

  function updateGrandToggle(button, isGrand, index) {
    button.classList.toggle('is-active', isGrand);
    button.setAttribute('aria-pressed', String(isGrand));
    button.setAttribute('aria-label',
      isGrand
        ? '取消第 ' + (index + 1) + ' 个奖项的大奖标记'
        : '将第 ' + (index + 1) + ' 个奖项设为大奖');
    button.title = isGrand
      ? '已设为大奖，点击取消'
      : '设为大奖（抽中时弹出祝贺窗口）';
  }

  function onPrizeListClick(event) {
    var grandButton = event.target.closest('.grand-toggle');

    if (grandButton) {
      if (isBusy()) {
        return;
      }

      var grandRow = grandButton.closest('.prize-row');
      if (!grandRow) {
        return;
      }

      var grandIndex = Number(grandRow.dataset.index);
      var grandPrize = state.prizes[grandIndex];
      if (!grandPrize) {
        return;
      }

      grandPrize.isGrand = !grandPrize.isGrand;
      state.model = getModel();
      updateGrandToggle(grandButton, grandPrize.isGrand, grandIndex);
      showToast(grandPrize.isGrand
        ? '已设为大奖，抽中时会弹出祝贺窗口'
        : '已取消大奖标记');
      return;
    }

    var button = event.target.closest('.remove-prize');
    if (!button || isBusy()) {
      return;
    }

    if (state.prizes.length <= 1) {
      showToast('奖池至少需要一个奖项');
      return;
    }

    var row = button.closest('.prize-row');
    if (!row) {
      return;
    }

    var index = Number(row.dataset.index);
    if (!Number.isInteger(index) || !state.prizes[index]) {
      return;
    }

    state.prizes.splice(index, 1);
    renderPrizeRows();
    handlePoolChange();
    showToast('已删除奖项');

    window.requestAnimationFrame(function () {
      els.addPrizeBtn.focus({ preventScroll: true });
    });
  }

  function onAddPrize() {
    if (isBusy()) {
      return;
    }

    if (state.prizes.length >= MAX_PRIZES) {
      showToast('最多支持 ' + MAX_PRIZES + ' 个奖项');
      return;
    }

    state.prizes.push({
      name: '新奖项',
      weightInput: '10',
      color: pickColor(),
      isGrand: false
    });

    renderPrizeRows();
    handlePoolChange();

    window.requestAnimationFrame(function () {
      var rows = els.prizeList.querySelectorAll('.prize-row');
      var lastRow = rows[rows.length - 1];
      var nameInput = lastRow ? lastRow.querySelector('.prize-name') : null;
      if (nameInput) {
        nameInput.focus();
        nameInput.select();
      }
    });
  }

  function resetPool() {
    if (isBusy()) {
      return;
    }

    if (!window.confirm('恢复示例奖池会覆盖当前奖项与权重，是否继续？')) {
      return;
    }

    state.prizes = createDefaultPrizes();
    renderPrizeRows();
    handlePoolChange();
    showToast('已恢复示例奖池');
  }

  function clearHistory() {
    if (isBusy()) {
      return;
    }

    state.history = [];
    state.totalDraws = 0;
    renderHistory();
    els.statDraws.textContent = formatInteger(state.totalDraws);
    resetResultCard();
    syncInteractionState();
    showToast('已清空抽奖记录');
  }

  function bindEvents() {
    els.drawBtn.addEventListener('click', drawOnce);
    els.tenBtn.addEventListener('click', drawTen);

    els.wheelStage.addEventListener('click', drawOnce);
    els.wheelStage.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        drawOnce();
      }
    });

    els.prizeList.addEventListener('input', onPrizeInput);
    els.prizeList.addEventListener('focusout', onPrizeFocusOut);
    els.prizeList.addEventListener('click', onPrizeListClick);

    els.addPrizeBtn.addEventListener('click', onAddPrize);
    els.resetBtn.addEventListener('click', resetPool);
    els.clearHistoryBtn.addEventListener('click', clearHistory);

    els.sampleOptions.addEventListener('click', function (event) {
      var button = event.target.closest('.sample-btn');
      if (!button || state.verifying) {
        return;
      }

      var sampleSize = Number(button.dataset.sample);
      if (!Number.isFinite(sampleSize) || sampleSize <= 0) {
        return;
      }

      state.sampleSize = sampleSize;
      syncInteractionState();
    });

    els.runVerifyBtn.addEventListener('click', runVerification);

    els.tenCloseBtn.addEventListener('click', function () {
      setTenDialogOpen(false);
    });

    els.tenAgainBtn.addEventListener('click', drawTen);

    els.tenDialog.addEventListener('click', function (event) {
      if (event.target === els.tenDialog) {
        setTenDialogOpen(false);
      }
    });

    els.grandCloseBtn.addEventListener('click', function () {
      setGrandDialogOpen(false);
    });

    els.grandDialog.addEventListener('click', function (event) {
      if (event.target === els.grandDialog) {
        setGrandDialogOpen(false);
      }
    });
  }

  function setupResizeHandling() {
    if (typeof ResizeObserver === 'function') {
      var observer = new ResizeObserver(function () {
        scheduleWheelRedraw();
      });
      observer.observe(els.wheelStage);
    }

    window.addEventListener('resize', scheduleWheelRedraw);
  }

  /* ------------------------------------------------------------------ *
   * 启动
   * ------------------------------------------------------------------ */

  function init() {
    updateEntropyBadge();
    renderPrizeRows();
    bindEvents();

    els.wheelCanvas.style.transition = 'none';
    els.wheelCanvas.style.transform = 'rotate(0rad)';

    handlePoolChange();
    renderHistory();
    els.statDraws.textContent = formatInteger(state.totalDraws);
    syncInteractionState();
    setupResizeHandling();
    setupInstallPrompt();
    registerServiceWorker();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
}());
