  /* ---------------- 图表 ---------------- */
  // P-2：画布常驻。切月份时把同一块 <canvas> 搬到新的槽位里，
  // 图表实例不销毁，只换数据 → 少掉每次切换 10ms 左右的 delete/init 开销。
  var canvasCache = {};
  function mountCanvas(id) {
    var slot = document.querySelector('.chart-slot[data-chart="' + id + '"]');
    if (!slot) return null;
    var cv = canvasCache[id];
    if (!cv) {
      cv = document.createElement('canvas');
      cv.setAttribute('role', 'img');
      canvasCache[id] = cv;
    }
    if (cv.parentNode !== slot) {
      slot.innerHTML = '';
      slot.appendChild(cv);
    }
    return cv;
  }
  function destroyCharts() {
    // 只在整页卸载/重置时用；日常渲染走 canvas 复用
    Object.keys(canvasCache).forEach(function (id) { delete canvasCache[id]; });
    ST.charts.forEach(function (c) { try { c.destroy(); } catch (e) { } });
    ST.charts = [];
    ST.chartMap = {};
  }
  function mkChart(id, cfg) {
    var el = mountCanvas(id);
    if (!el) return null;

    // P-2：同 id 同类型时复用实例，只换数据（省掉每次切页重建图表）
    var prev = ST.chartMap[id];
    if (prev && prev.canvas && prev.canvas.isConnected && prev.canvas === el &&
        prev.config && prev.config.type === cfg.type) {
      try {
        prev.data = cfg.data;
        prev.options = cfg.options;
        prev.update('none');
        return prev;
      } catch (e) { /* 回落到重建 */ }
    }
    if (prev) { try { prev.destroy(); } catch (e) { } delete ST.chartMap[id]; }
    var c = new Chart(el, cfg);
    ST.chartMap[id] = c;
    ST.charts.push(c);
    return c;
  }
  function baseOpts() {
    return {
      responsive: true, maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          display: true, position: 'top', align: 'end',
          labels: { boxWidth: 9, boxHeight: 9, usePointStyle: true, pointStyle: 'circle', font: { size: 11 }, color: C.muted, padding: 12 }
        },
        tooltip: {
          backgroundColor: 'rgba(13,40,30,.94)', padding: 10, cornerRadius: 8, titleFont: { size: 11 }, bodyFont: { size: 12 },
          displayColors: true, boxWidth: 8, boxHeight: 8, usePointStyle: true,
          callbacks: {
            label: function (ctx) {
              var v = ctx.parsed.y != null ? ctx.parsed.y : ctx.parsed.x;
              return ' ' + ctx.dataset.label + '：' + (ctx.dataset.unit === '%' ? U.num(v, 1) + '%' : moneyFmt(v));
            }
          }
        }
      },
      scales: {
        x: { grid: { display: false }, border: { display: false }, ticks: { color: C.muted, font: { size: 11 } } },
        y: {
          beginAtZero: true, border: { display: false },
          grid: { color: C.grid, drawTicks: false },
          maxTicksLimit: 5,
          ticks: { color: C.muted, font: { size: 10 }, padding: 6, maxTicksLimit: 5, callback: function (v) { return v === 0 ? '0' : wanFmt(v).replace('.0万', '万'); } }
        }
      }
    };
  }

  function gradient(ctx, area, color) {
    if (!area) return color;
    var g = ctx.createLinearGradient(0, area.top, 0, area.bottom);
    g.addColorStop(0, hexA(color, 0.28));
    g.addColorStop(1, hexA(color, 0.02));
    return g;
  }
  function hexA(hex, a) {
    var h = hex.replace('#', '');
    var r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
    return 'rgba(' + r + ',' + g + ',' + b + ',' + a + ')';
  }

  function drawOverviewCharts() {
    var t = FB.trend('overview', ST.month, 6);
    var o = baseOpts();
    o.plugins.legend.display = true;
    mkChart('chartTrend', {
      type: 'bar',
      data: {
        labels: t.labels,
        datasets: [
          {
            label: '收入', data: t.income, backgroundColor: C.green, borderRadius: 4, barPercentage: .52, categoryPercentage: .62,
            order: 3, yAxisID: 'y'
          },
          {
            label: '经营支出', data: t.expense, backgroundColor: C.amber, borderRadius: 4, barPercentage: .52, categoryPercentage: .62,
            order: 2, yAxisID: 'y'
          },
          {
            label: '经营利润', data: t.profit, type: 'line', borderColor: C.purple, backgroundColor: C.purple,
            borderWidth: 2.4, tension: .35, pointRadius: 3.4, pointBackgroundColor: '#fff', pointBorderWidth: 2,
            order: 1, yAxisID: 'y'
          }
        ]
      },
      options: o
    });

    var s = FB.structure('income', ST.month);
    var items = s.items.length ? s.items : [{ label: '暂无数据', value: 0 }];
    var palette = C.pal;
    var totalV = items.reduce(function (a, b) { return a + b.value; }, 0);
    mkChart('chartStruct', {
      type: 'doughnut',
      data: {
        labels: items.map(function (i) { return i.label; }),
        datasets: [{
          data: items.map(function (i) { return i.value; }),
          backgroundColor: items.map(function (_, i) { return palette[i % palette.length]; }),
          borderColor: '#fff', borderWidth: 2, hoverOffset: 6
        }]
      },
      options: {
        responsive: true, maintainAspectRatio: false, cutout: '62%',
        plugins: {
          legend: {
            position: 'right', labels: {
              boxWidth: 8, boxHeight: 8, usePointStyle: true, pointStyle: 'circle', font: { size: 11 }, color: C.muted, padding: 10,
              generateLabels: function (chart) {
                var ds = chart.data.datasets[0];
                var sum = (ds.data || []).reduce(function (a, b) { return a + (+b || 0); }, 0);
                return chart.data.labels.map(function (l, i) {
                  var p = sum ? (ds.data[i] / sum * 100) : 0;
                  return { text: l + '  ' + U.num(p, 1) + '%', fillStyle: ds.backgroundColor[i], strokeStyle: '#fff', lineWidth: 0, index: i, pointStyle: 'circle' };
                });
              }
            }
          },
          tooltip: {
            callbacks: {
              label: function (ctx) {
                var d = (ctx.chart.data.datasets[0].data || []).reduce(function (a, b) { return a + (+b || 0); }, 0);
                var p = d ? (ctx.parsed / d * 100) : 0;
                return ' ' + ctx.label + '：' + moneyFmt(ctx.parsed) + '（' + U.num(p, 1) + '%）';
              }
            }
          }
        }
      },
      plugins: [centerText(totalV)]
    });
  }

  function centerText(total) {
    return {
      id: 'centerText',
      afterDraw: function (chart) {
        var ctx = chart.ctx, area = chart.chartArea;
        if (!area) return;
        var x = (area.left + area.right) / 2, y = (area.top + area.bottom) / 2;
        var ds = chart.data.datasets[0] && chart.data.datasets[0].data || [];
        var live = ds.reduce(function (a, b) { return a + (+b || 0); }, 0);
        ctx.save();
        ctx.textAlign = 'center';
        ctx.fillStyle = C.greenDark;
        ctx.font = '600 17px ' + getComputedStyle(document.body).fontFamily;
        ctx.fillText(wanFmt(live), x, y - 2);
        ctx.fillStyle = C.muted;
        ctx.font = '400 11px ' + getComputedStyle(document.body).fontFamily;
        ctx.fillText('本月收入', x, y + 16);
        ctx.restore();
      }
    };
  }

  // v35：责任预算执行率走势（整体 + 各部门），画在报表→预算执行页
  function drawOwnerTrend() {
    if (!window.Chart) return;
    var tr = FB.ownerBudgetTrend(ST.month, 6);
    var labels = tr.months.map(function (m) { return U.mShort(m.month); });
    var overall = tr.months.map(function (m) { return m.rate == null ? null : Math.round(m.rate * 1000) / 10; });
    var ds = [{
      label: '整体执行率', data: overall, borderColor: '#0F6B4F', borderWidth: 2.6,
      tension: .35, pointRadius: 3, pointBackgroundColor: '#fff', pointBorderWidth: 2, pointBorderColor: '#0F6B4F',
      fill: false
    }];
    var palette = ['#C9A227', '#8B5CF6', '#2563EB', '#DC2626', '#0EA5E9', '#F97316', '#14B8A6'];
    tr.owners.forEach(function (o, i) {
      if (!o.hit) return;
      ds.push({
        label: o.name, data: o.series.map(function (v) { return v == null ? null : Math.round(v * 1000) / 10; }),
        borderColor: palette[i % palette.length], borderWidth: 1.6, borderDash: [4, 3],
        tension: .35, pointRadius: 2, fill: false, spanGaps: false
      });
    });
    var o2 = baseOpts();
    o2.plugins.legend.display = true;
    o2.plugins.legend.position = 'bottom';
    o2.plugins.legend.labels = { boxWidth: 10, font: { size: 10 } };
    o2.scales.y = { beginAtZero: true, ticks: { maxTicksLimit: 6, callback: function (v) { return v + '%'; } }, grid: { color: 'rgba(0,0,0,.06)' } };
    o2.scales.y.title = { display: false };
    mkChart('ownerTrend', { type: 'line', data: { labels: labels, datasets: ds }, options: o2 });
  }

  function drawModuleCharts(M) {
    var TN = ST.trendN || 6;
    var t = FB.trend(ST.mod, ST.month, TN);
    var o = baseOpts();
    o.plugins.legend.display = false;

    if (ST.mod === 'budget') {
      // 预算：预算 vs 实际 双线
      var ms = [];
      for (var i = TN - 1; i >= 0; i--) ms.push(U.mShift(ST.month, -i));
      var budSeries = ms.map(function (m) {
        return FB.sum(FB.monthly('budget', m), function (r) { return r.budgetAmt; });
      });
      var actSeries = ms.map(function (m) {
        // v33：实际发生改为从账里取（auto）；标 manual 的老记录仍用手填值
        return FB.budgetActual(m);
      });
      o.plugins.legend.display = true;
      mkChart('chartTrend', {
        type: 'line',
        data: {
          labels: ms.map(U.mShort),
          datasets: [
            {
              label: '预算金额', data: budSeries, borderColor: C.muted, borderDash: [5, 4], borderWidth: 1.8,
              tension: .35, pointRadius: 0, fill: false
            },
            {
              label: '实际发生', data: actSeries, borderColor: C.green, borderWidth: 2.6, tension: .35,
              pointRadius: 3.2, pointBackgroundColor: '#fff', pointBorderWidth: 2, pointBorderColor: C.green,
              fill: true, backgroundColor: function (ctx) { return gradient(ctx.chart.ctx, ctx.chart.chartArea, C.green); }
            }
          ]
        },
        options: o
      });
    } else {
      mkChart('chartTrend', {
        type: 'line',
        data: {
          labels: t.labels,
          datasets: [{
            label: '金额', data: t.values, borderColor: C.green, borderWidth: 2.6, tension: .35,
            pointRadius: 3.2, pointBackgroundColor: '#fff', pointBorderWidth: 2, pointBorderColor: C.green,
            fill: true, backgroundColor: function (ctx) { return gradient(ctx.chart.ctx, ctx.chart.chartArea, C.green); }
          }]
        },
        options: o
      });
    }

    // 右侧结构图
    var s = FB.structure(ST.mod, ST.month);
    var items = s.items.slice(0, 6);
    if (!items.length) items = [{ label: '暂无数据', value: 0 }];
    var isPct = s.unit === 'pct';
    var palette = [C.pal[0], C.pal[1], C.pal[2], C.palSoft, C.pal[3]];
    var so = {
      responsive: true, maintainAspectRatio: false, indexAxis: 'y',
      layout: { padding: { right: 6 } },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: 'rgba(13,40,30,.94)', padding: 10, cornerRadius: 8, displayColors: false,
          callbacks: {
            label: function (ctx) {
              var it = items[ctx.dataIndex];
              var v = ctx.parsed.x;
              var head = isPct ? U.num(v * 100, 1) + '%' : wanFmt(v);
              return (it && it.sub ? head + '  ·  ' + it.sub : ' ' + head);
            }
          }
        }
      },
      scales: {
        x: {
          beginAtZero: true, border: { display: false }, grid: { color: C.grid, drawTicks: false },
          ticks: {
            color: C.muted, font: { size: 10 }, maxTicksLimit: 5,
            callback: function (v) { return isPct ? Math.round(v * 100) + '%' : (v === 0 ? '0' : wanFmt(v).replace('.0万', '万')); }
          }
        },
        y: { border: { display: false }, grid: { display: false }, ticks: { color: C.ink, font: { size: 11.5 }, padding: 4 } }
      }
    };
    mkChart('chartStruct', {
      type: 'bar',
      data: {
        labels: items.map(function (i) { return i.label; }),
        datasets: [{
          data: items.map(function (i) { return i.value; }),
          backgroundColor: items.map(function (_, i2) { return palette[Math.min(i2, palette.length - 1)]; }),
          borderRadius: 5, barPercentage: .62, categoryPercentage: .78
        }]
      },
      options: so,
      plugins: [barValueLabels(items, isPct)]
    });
  }

  function barValueLabels(items, isPct) {
    return {
      id: 'barValueLabels',
      afterDatasetsDraw: function (chart) {
        var ctx = chart.ctx;
        var meta = chart.getDatasetMeta(0);
        ctx.save();
        ctx.font = '600 10.5px ' + getComputedStyle(document.body).fontFamily;
        ctx.textBaseline = 'middle';
        meta.data.forEach(function (bar, i) {
          var it = items[i] || {};
          var txt = isPct ? U.num((it.value || 0) * 100, 1) + '%' : wanFmt(it.value);
          ctx.fillStyle = C.ink;
          var x = bar.x + 6;
          var maxX = chart.chartArea.right;
          ctx.textAlign = 'left';
          if (x + ctx.measureText(txt).width > maxX) { ctx.textAlign = 'right'; x = bar.x - 6; }
          ctx.fillText(txt, x, bar.y);
        });
        ctx.restore();
      }
    };
  }

