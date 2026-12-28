document.addEventListener("DOMContentLoaded", () => {
  // Initialize UI elements after DOM loads
  const tabCountElem = document.getElementById("tab-count");
  const windowCountElem = document.getElementById("window-count");
  const totalTabsCell = document.getElementById("all-time-tabs");
  const resetButton = document.getElementById("resetButton");
  const inputDays = document.getElementById("numOfDays");
  const ctx = document.getElementById("chart").getContext("2d");
  const timeCtx = document.getElementById("timeChart").getContext("2d");
  const dateFormatSelect = document.getElementById("dateFormat");
  const tabWindowToggle = document.getElementById("toggleTabWindow");
  const tabs = document.querySelectorAll(".tab");
  const tabContents = document.querySelectorAll(".tab-content");
  const timeButtons = document.querySelectorAll(".chartOptions button");
  const exportButton = document.getElementById("exportButton");
  const importButton = document.getElementById("importButton");
  const importFileInput = document.getElementById("importFileInput");

  // Settings and chart variables
  const validTimeRanges = ['today', 'week', 'month', 'year', 'allTime'];
  const timeButtonMap = {
    today: document.getElementById('todayButton'),
    week: document.getElementById('weekButton'),
    month: document.getElementById('monthButton'),
    year: document.getElementById('yearButton'),
    allTime: document.getElementById('allTimeButton'),
  };
  let stepEnabled = false, autoScaleMode = 'on', dateFormatType = 'dd/mm', showTabsNumber = true, selectedTimeRange = 'today';
  let chart, timeChart;
  let lastTimeChartData = null, lastTimeChartRange = 'today';
  const autoScaleToggle = document.getElementById('autoScaleToggle');
  const autoScaleContainer = document.getElementById('autoScaleContainer');
  const validAutoScaleModes = ['off', 'on', 'smart'];
  const autoScaleTooltips = {
    off: 'Auto scale: Off (Y-axis starts at 0)',
    on: 'Auto scale: On (fits all data points)',
    smart: 'Auto scale: Smart (ignores brief sudden drops, e.g. from Chrome restarts or crashes)'
  };

  const syncAutoScaleUI = () => {
    autoScaleToggle.dataset.mode = autoScaleMode;
    autoScaleToggle.checked = autoScaleMode !== 'off';
    autoScaleToggle.indeterminate = autoScaleMode === 'smart';
    const tooltip = autoScaleTooltips[autoScaleMode];
    autoScaleContainer.title = tooltip;
    autoScaleToggle.title = tooltip;
  };

  // Selectively remove brief sudden drops to very low tab counts (e.g. crash/restore blips)
  const filterUnintentionalDrops = (entries) => {
    if (!Array.isArray(entries) || entries.length < 5) return entries;
    const sortedCounts = entries.map(e => e.tabCount).sort((a, b) => a - b);
    const median = sortedCounts[Math.floor(sortedCounts.length / 2)];
    if (median < 15) return entries;

    const dropThreshold = Math.max(5, median * 0.25);
    const normalThreshold = median * 0.5;
    const maxDropDurationMs = 20 * 60 * 1000;
    const dropIndices = new Set();

    let i = 0;
    while (i < entries.length) {
      if (entries[i].tabCount <= dropThreshold) {
        const start = i;
        while (i < entries.length && entries[i].tabCount <= dropThreshold) {
          i++;
        }
        const end = i - 1;
        const prev = start > 0 ? entries[start - 1] : null;
        const next = i < entries.length ? entries[i] : null;
        const runLength = end - start + 1;
        const duration = entries[end].timestamp - entries[start].timestamp;

        const isBoundedByNormal =
          prev && next &&
          prev.tabCount >= normalThreshold &&
          next.tabCount >= normalThreshold;

        if (isBoundedByNormal && (runLength <= 3 || duration <= maxDropDurationMs)) {
          for (let j = start; j <= end; j++) {
            dropIndices.add(j);
          }
        }
      } else {
        i++;
      }
    }

    return dropIndices.size > 0
      ? entries.filter((_, idx) => !dropIndices.has(idx))
      : entries;
  };

  // Theme helper following system/Chrome preference
  const darkModeQuery = window.matchMedia('(prefers-color-scheme: dark)');
  const getChartTheme = () => {
    const isDark = darkModeQuery.matches;
    return {
      tickColor: isDark ? '#e8eaed' : 'black',
      legendColor: isDark ? '#e8eaed' : '#3c4043',
      gridColor: isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.1)',
      lineColor: isDark ? 'rgb(102, 157, 246)' : 'rgb(26, 115, 232)',
      lineFillStart: isDark ? 'rgba(102, 157, 246, 0.45)' : 'rgba(26, 115, 232, 0.5)',
      lineFillEnd: isDark ? 'rgba(102, 157, 246, 0)' : 'rgba(26, 115, 232, 0)',
    };
  };

  // Helper: update badge on popup via background operations
  const updateBadge = () => {
    chrome.storage.local.get({ showTabsNumber: true }, (result) => {
      if (result.showTabsNumber) {
        chrome.tabs.query({}, (tabs) => {
          chrome.action.setBadgeText({ text: tabs.length.toString() });
        });
      } else {
        chrome.windows.getAll({ populate: true }, (windows) => {
          chrome.action.setBadgeText({ text: windows.length.toString() });
        });
      }
    });
  };

  // Event: reset total tabs count and update the UI
  resetButton.addEventListener("click", () => {
    if (confirm("Are you sure you want to reset the total tabs count?")) {
      chrome.storage.local.set({ totalTabs: 0 }, () => {
        totalTabsCell.textContent = 0;
      });
    }
  });

  // Render daily tabs chart using Chart.js based on stored results
  const renderChart = (result) => {
    const now = new Date();
    const numOfDays = parseInt(inputDays.value);
    const dates = [], tabCounts = [], windowCounts = [];
    
    if (dateFormatType === 'mmm-yyyy' || dateFormatType === 'yyyy') {
      // Aggregate data by month or year
      const aggregatedData = {};
      
      for (let i = numOfDays - 1; i >= 0; i--) {
        let date = new Date(now);
        date.setDate(now.getDate() - i);
        const year = date.getFullYear();
        const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        
        let key;
        if (dateFormatType === 'yyyy') {
          key = `${year}`;
        } else {
          key = `${monthNames[date.getMonth()]} ${year}`;
        }
        
        const dayData = result[date.toLocaleDateString()] || { tabs: 0, windows: 0 };
        
        if (!aggregatedData[key]) {
          aggregatedData[key] = { tabs: [], windows: [] };
        }
        aggregatedData[key].tabs.push(dayData.tabs || 0);
        aggregatedData[key].windows.push(dayData.windows || 0);
      }
      
      // Calculate averages for each period
      Object.keys(aggregatedData).forEach(key => {
        dates.push(key);
        const tabAvg = aggregatedData[key].tabs.reduce((a, b) => a + b, 0) / aggregatedData[key].tabs.length;
        const windowAvg = aggregatedData[key].windows.reduce((a, b) => a + b, 0) / aggregatedData[key].windows.length;
        tabCounts.push(Math.round(tabAvg));
        windowCounts.push(Math.round(windowAvg));
      });
      
    } else {
      // Daily data for DD/MM and MM/DD formats
      for (let i = numOfDays - 1; i >= 0; i--) {
        let date = new Date(now);
        date.setDate(now.getDate() - i);
        const day = String(date.getDate()).padStart(2, '0');
        const month = String(date.getMonth() + 1).padStart(2, '0');
        
        let displayDate;
        if (dateFormatType === 'mm/dd') {
          displayDate = `${month}/${day}`;
        } else {
          displayDate = `${day}/${month}`;
        }
        
        dates.push(displayDate);
        const dayData = result[date.toLocaleDateString()] || { tabs: 0, windows: 0 };
        tabCounts.push(dayData.tabs || 0);
        windowCounts.push(dayData.windows || 0);
      }
    }
    
    if (chart) chart.destroy();
    const theme = getChartTheme();
    // Create a gradient fill for the line chart
    const fillGradient = ctx.createLinearGradient(0, 0, 0, ctx.canvas.height);
    fillGradient.addColorStop(0, theme.lineFillStart);
    fillGradient.addColorStop(1, theme.lineFillEnd);

    chart = new Chart(ctx, {
      data: {
        labels: dates,
        datasets: [
          {
            type: "line",
            label: "Tab count",
            data: tabCounts,
            borderColor: theme.lineColor,
            borderWidth: 2,
            fill: true,
            backgroundColor: fillGradient,
            pointRadius: 2,
            tension: 0.1,
          },
          {
            type: "bar",
            label: "Window count",
            data: windowCounts,
            borderColor: "rgb(242, 86, 58)",
            borderWidth: 2,
            backgroundColor: "rgba(242, 86, 58, 0.4)",
            order: 2,
            barThickness: 20,
            borderRadius: 50,
          },
        ],
      },
      options: {
        responsive: true,
        plugins: {
          legend: {
            labels: {
              color: theme.legendColor,
            },
          },
        },
        scales: {
          x: {
            grid: { color: theme.gridColor },
            ticks: {
              color: theme.tickColor,
              autoSkip: true,
              maxRotation: 0,
              minRotation: 0
            }
          },
          y: {
            beginAtZero: true,
            grid: { color: theme.gridColor },
            ticks: { color: theme.tickColor }
          }
        },
      },
    });
  };

  // Update main stats by requesting stored data from background
  const updateMainStats = () => {
    chrome.runtime.sendMessage({ action: "getData" }, (response) => {
      tabCountElem.textContent = response.tabCount;
      windowCountElem.textContent = response.windowCount;
      totalTabsCell.textContent = response.result.totalTabs || 0;
      renderChart(response.result);
    });
  };

  // Helper to determine time unit for chart based on range
  const getTimeUnit = (range) => {
    switch (range) {
      case 'today': return 'hour';
      case 'week': 
      case 'month': return 'day';
      case 'year': return 'week';
      case 'allTime': return 'month';
      default: return 'day';
    }
  };

  // Create timeChart using Chart.js for the time-based graph
  const createTimeChart = (data, range) => {
    lastTimeChartData = data;
    lastTimeChartRange = range;
    if (timeChart) timeChart.destroy();
    const chartData = autoScaleMode === 'smart' ? filterUnintentionalDrops(data) : data;
    const theme = getChartTheme();
    const timeUnit = getTimeUnit(range);
    timeChart = new Chart(timeCtx, {
      type: 'line',
      data: {
        labels: chartData.map(entry => new Date(entry.timestamp)),
        datasets: [{
          label: '',
          data: chartData.map(entry => entry.tabCount),
          borderColor: theme.lineColor,
          borderWidth: 1,
          fill: true,
          backgroundColor: theme.lineFillStart,
          pointRadius: 0,
          tension: 0.1,
          stepped: stepEnabled ? 'before' : false,
        }]
      },
      options: {
        scales: {
          x: {
            type: 'time',
            grid: { color: theme.gridColor },
            time: {
              unit: timeUnit, // dynamically set time unit
              tooltipFormat: 'MMM d, HH:mm',
              displayFormats: {
                hour: 'HH:mm',
                day: 'MMM d',
                week: 'MMM d',
                month: 'MMM yyyy',
                year: 'yyyy'
              }
            },
            ticks: {
              color: theme.tickColor,
              autoSkip: true,
              maxTicksLimit: range === 'allTime' ? 12 : 13
            }
          },
          y: {
            beginAtZero: autoScaleMode === 'off',
            grid: { color: theme.gridColor },
            ticks: {
              color: theme.tickColor,
              maxTicksLimit: 8
            }
          }
        },
        plugins: { legend: { display: false } }
      }
    });
  };

  // Request data for time-based graph and update timeChart
  const updateTimeChart = (range) => {
    chrome.runtime.sendMessage({ action: 'getTabData', range }, (response) => {
      createTimeChart(response.data, range);
    });
  };

  const setActiveTimeButton = (range) => {
    timeButtons.forEach(btn => btn.classList.remove('active'));
    if (timeButtonMap[range]) {
      timeButtonMap[range].classList.add('active');
    }
  };

  const selectTimeRange = (range) => {
    selectedTimeRange = validTimeRanges.includes(range) ? range : 'today';
    chrome.storage.local.set({ selectedTimeRange });
    setActiveTimeButton(selectedTimeRange);
    updateTimeChart(selectedTimeRange);
  };

  // Attach event listeners to time interval buttons and toggles
  validTimeRanges.forEach(range => {
    timeButtonMap[range].addEventListener('click', () => selectTimeRange(range));
  });

  // Update chart colors if system/Chrome theme changes while popup is open
  darkModeQuery.addEventListener('change', () => {
    updateMainStats();
    if (timeChart) {
      updateTimeChart(selectedTimeRange);
    }
  });

  autoScaleToggle.addEventListener('click', () => {
    const nextIndex = (validAutoScaleModes.indexOf(autoScaleMode) + 1) % validAutoScaleModes.length;
    autoScaleMode = validAutoScaleModes[nextIndex];
    syncAutoScaleUI();
    chrome.storage.local.set({ autoScaleMode, autoScale: autoScaleMode !== 'off' });
    if (lastTimeChartData) {
      createTimeChart(lastTimeChartData, lastTimeChartRange);
    }
  });

  document.getElementById('stepToggle').addEventListener('change', function() {
    stepEnabled = this.checked;
    chrome.storage.local.set({ stepEnabled });
    if (timeChart) {
      timeChart.data.datasets[0].stepped = stepEnabled ? 'before' : false;
      timeChart.update();
    }
  });

  // Update statistics on input change events and update storage settings
  inputDays.addEventListener("change", () => {
    chrome.storage.local.set({ numOfDays: inputDays.value });
    updateMainStats();
  });
  dateFormatSelect.addEventListener("change", () => {
    dateFormatType = dateFormatSelect.value;
    chrome.storage.local.set({ dateFormatType });
    updateMainStats();
  });
  tabWindowToggle.addEventListener("change", () => {
    showTabsNumber = tabWindowToggle.checked;
    chrome.storage.local.set({ showTabsNumber });
    updateBadge();
  });

  // Tab switching logic: lazy-load timeChart when second tab is accessed
  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => {
      tabs.forEach(t => t.classList.remove("active"));
      tabContents.forEach(tc => tc.classList.remove("active"));
      tab.classList.add("active");
      tabContents[index].classList.add("active");
      if (index === 1 && !timeChart) {
        updateTimeChart(selectedTimeRange);
      }
    });
  });

  // Set default active tab on load
  tabs[0].classList.add("active");
  tabContents[0].classList.add("active");

  // Initialize settings from storage then update main UI stats and set toggle states
  chrome.storage.local.get({
    stepEnabled: true,
    autoScale: true,
    autoScaleMode: null,
    numOfDays: 7,
    dateFormatType: 'dd/mm',
    showTabsNumber: true,
    selectedTimeRange: 'today'
  }, (result) => {
    stepEnabled = result.stepEnabled;
    autoScaleMode = validAutoScaleModes.includes(result.autoScaleMode)
      ? result.autoScaleMode
      : (result.autoScale ? 'on' : 'off');
    inputDays.value = result.numOfDays;
    dateFormatType = result.dateFormatType;
    dateFormatSelect.value = dateFormatType;
    showTabsNumber = result.showTabsNumber;
    tabWindowToggle.checked = showTabsNumber;
    selectedTimeRange = validTimeRanges.includes(result.selectedTimeRange) ? result.selectedTimeRange : 'today';
    // Restore second tab toggle states and time range button
    syncAutoScaleUI();
    document.getElementById('stepToggle').checked = stepEnabled;
    setActiveTimeButton(selectedTimeRange);
    updateBadge();
    updateMainStats(); // Initial rendering of daily tabs chart
  });

  // --- Export / Import functionality ---
  const historyLimit = 10000;
  const getDayTimestamp = (timestamp) => {
    const date = new Date(timestamp);
    return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  };

  const mergeArchivedHistory = (archives, rawEntries) => {
    const buckets = new Map();
    const seenArchives = new Set();
    archives.forEach(entry => {
      const samples = Number(entry.samples) || 1;
      const tabCount = Number(entry.tabCount);
      const timestamp = Number(entry.timestamp);
      if (!Number.isFinite(timestamp) || !Number.isFinite(tabCount) || !Number.isFinite(samples)) return;
      const signature = `${timestamp}:${tabCount}:${samples}`;
      if (seenArchives.has(signature)) return;
      seenArchives.add(signature);

      const bucket = buckets.get(timestamp) || { timestamp, tabCount: 0, samples: 0 };
      bucket.tabCount += tabCount;
      bucket.samples += samples;
      buckets.set(timestamp, bucket);
    });
    rawEntries.forEach(entry => {
      const timestamp = getDayTimestamp(Number(entry.timestamp));
      const tabCount = Number(entry.tabCount);
      if (!Number.isFinite(timestamp) || !Number.isFinite(tabCount)) return;
      const bucket = buckets.get(timestamp) || { timestamp, tabCount: 0, samples: 0 };
      bucket.tabCount += tabCount;
      bucket.samples += 1;
      buckets.set(timestamp, bucket);
    });
    return Array.from(buckets.values()).sort((a, b) => a.timestamp - b.timestamp);
  };

  const mergeImportedData = (current, imported) => {
    const currentHistory = Array.isArray(current.tabHistory) ? current.tabHistory : [];
    const importedHistory = Array.isArray(imported.tabHistory) ? imported.tabHistory : [];
    const uniqueHistory = new Map();
    [...currentHistory, ...importedHistory].forEach(entry => {
      if (typeof entry.timestamp === 'number' && typeof entry.tabCount === 'number') {
        uniqueHistory.set(`${entry.timestamp}:${entry.tabCount}`, entry);
      }
    });

    const combinedHistory = Array.from(uniqueHistory.values())
      .sort((a, b) => a.timestamp - b.timestamp);
    const overflow = combinedHistory.length > historyLimit
      ? combinedHistory.slice(0, combinedHistory.length - historyLimit)
      : [];

    const merged = { ...imported, ...current };
    merged.tabHistory = combinedHistory.slice(-historyLimit);
    merged.tabHistoryArchive = mergeArchivedHistory([
      ...(Array.isArray(imported.tabHistoryArchive) ? imported.tabHistoryArchive : []),
      ...(Array.isArray(current.tabHistoryArchive) ? current.tabHistoryArchive : [])
    ], overflow);

    if (typeof current.totalTabs === 'number' || typeof imported.totalTabs === 'number') {
      merged.totalTabs = Math.max(current.totalTabs || 0, imported.totalTabs || 0);
    }
    return merged;
  };

  exportButton.addEventListener('click', () => {
    chrome.storage.local.get(null, (allData) => {
      const blob = new Blob([JSON.stringify(allData, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const timestamp = new Date().toISOString().replace(/[:.]/g,'-');
      a.href = url;
      a.download = `tab-counter-stats-backup-${timestamp}.json`;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      }, 0);
    });
  });

  importButton.addEventListener('click', () => {
    importFileInput.click();
  });

  importFileInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const json = JSON.parse(evt.target.result);
        if (typeof json !== 'object' || Array.isArray(json)) throw new Error('Invalid data format');
        if (!confirm('Importing will merge this backup with existing data. Continue?')) return;
        chrome.storage.local.get(null, (current) => {
          const mergedData = mergeImportedData(current, json);
          chrome.storage.local.set(mergedData, () => {
            // Refresh UI after import
            updateMainStats();
            updateTimeChart(selectedTimeRange);
            updateBadge();
            alert('Data imported and merged successfully.');
          });
        });
      } catch (err) {
        alert('Failed to import: ' + err.message);
      } finally {
        importFileInput.value = '';
      }
    };
    reader.onerror = () => {
      alert('Could not read file');
      importFileInput.value = '';
    };
    reader.readAsText(file);
  });
});
