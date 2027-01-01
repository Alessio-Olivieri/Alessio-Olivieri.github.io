(() => {
  "use strict";
  const asset = new URL("data/", document.currentScript.src);
  const $ = id => document.getElementById(`p14-${id}`);
  const [sweep, scenario, product, view, time, speed] = ["sweep", "scenario", "product", "view", "time", "speed"].map($);
  const canvas = $("map");
  const ctx = canvas.getContext("2d");
  const trail = document.createElement("canvas");
  trail.width = canvas.width;
  trail.height = canvas.height;
  const ink = trail.getContext("2d");
  const lang = document.documentElement.lang;
  const tr = (en, it) => lang === "it" ? it : en;
  const formatters = [0, 1, 2, 3, 5].map(digits => [digits, new Intl.NumberFormat(lang, {
    minimumFractionDigits: digits, maximumFractionDigits: digits
  })]);
  const formats = new Map(formatters);
  const fmt = (n, digits = 0) => formats.get(digits).format(n);
  const colors = ["#63dbc7", "#ffd580", "#ff9eb2", "#acb4ff", "#83c7ff"];
  const packetColors = ["#a7f0d1", "#ff9eb2", "#b3b0cd"];
  const packetDashes = [[], [6, 4], [1, 5]];
  const styles = {gbp: [], central: [6, 4], local: [2, 4]};
  const layers = {truth: ["gbp"], compare: ["central", "gbp"], isolation: ["local", "gbp"],
    gbp: ["gbp"], central: ["central"], local: ["local"]};
  const sweeps = {
    loss: [["gbp-fit", "0%"], ...[25, 50, 75, 90, 100].map(n => [`loss-${n}`, `${n}%`])],
    range: [["gbp-fit", tr("Unlimited", "Illimitato")], ...[0, 2, 3, 4].map(n => [`range-${n}`, `${n} m`])]
  };
  const detailCache = new Map();
  let reference, data, linkData, calibrationData, trailKey, trailTick = -1;
  let selection = 0, calibrationSelection = 0, animation = 0, lastTime = null, elapsed = 0;
  let playing = false, detailsFailed = false;

  async function pack(name) {
    const response = await fetch(new URL(`${name}.json.gz`, asset));
    if (!response.ok) throw new Error("Missing replay pack");
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return JSON.parse(new TextDecoder().decode(bytes));
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    return new Response(stream).json();
  }

  function samples(deltas, width, scale = 1) {
    let previous = Array(width).fill(0);
    return deltas.map(delta => {
      if (delta === null) {
        previous = Array(width).fill(0);
        return null;
      }
      previous = delta.map((value, i) => value + previous[i]);
      return previous.map(value => value / scale);
    });
  }

  function detail(condition) {
    if (!detailCache.has(condition)) {
      detailCache.set(condition, pack(`p14-${condition}`).then(value => {
        if (value.condition !== condition || Object.keys(data.fingerprints).some(
          key => value.fingerprints[key] !== data.fingerprints[key])) throw new Error("Replay fingerprint mismatch");
        for (const product of Object.keys(value.calibration)) {
          value.calibration[product] = value.calibration[product].map(track => samples(track, 5, 100));
        }
        return value;
      }).catch(error => {
        detailCache.delete(condition);
        throw error;
      }));
    }
    return detailCache.get(condition);
  }

  function populate() {
    scenario.replaceChildren(...sweeps[sweep.value].map(([value, name]) => new Option(name, value)));
  }

  function project([x, y]) {
    const [x0, y0, x1, y1] = data.bounds_cm;
    const scale = Math.min((canvas.height - 90) / (x1 - x0), (canvas.width - 90) / (y1 - y0));
    return [canvas.width / 2 + (y - (y0 + y1) / 2) * scale, canvas.height / 2 + (x - (x0 + x1) / 2) * scale];
  }

  function line(context, a, b) {
    context.beginPath();
    context.moveTo(...a);
    context.lineTo(...b);
    context.stroke();
  }

  function trace(context, paths, lo, hi, style, width, opacity, color) {
    context.setLineDash(style);
    context.lineWidth = width;
    context.globalAlpha = opacity;
    paths.forEach((path, i) => {
      context.strokeStyle = color || colors[i];
      context.beginPath();
      let open = false;
      for (let k = lo; k <= hi; k++) {
        if (path[k] === null) open = false;
        else if (open) context.lineTo(...project(path[k]));
        else {
          context.moveTo(...project(path[k]));
          open = true;
        }
      }
      context.stroke();
    });
    context.globalAlpha = 1;
  }

  function drawMap(k, start, pairs) {
    const [w, h] = [canvas.width, canvas.height];
    const markerScale = Math.min(2, Math.max(1, w / Math.max(1, canvas.clientWidth) / 1.6));
    const active = layers[view.value];
    const tracks = Object.fromEntries(active.map(layer => [layer,
      data.cases[layer === "gbp" ? scenario.value : `${layer}-fit`][product.value].paths]));
    const primary = tracks.gbp || tracks[active[0]];
    const actual = view.value === "truth";
    const source = tracks.gbp ? scenario.value : active[0] + "-fit";
    const solver = tracks.gbp ? "GBP" : view.selectedOptions[0].textContent;
    $("error-title").textContent = tr("Position error now", "Errore di posizione attuale") + " · " + solver + " (cm)";
    reference.errors[source][product.value].forEach((path, i) => {
      $("errors").children[i].lastChild.textContent = path[k] === null ? "—" : fmt(path[k], 1);
    });
    const key = `${view.value}/${product.value}/${scenario.value}`;
    if (trailKey !== key || k < trailTick) {
      ink.clearRect(0, 0, w, h);
      trailKey = key;
      trailTick = -1;
    }
    if (k > trailTick) {
      ink.lineJoin = "round";
      for (const layer of active) trace(ink, tracks[layer], Math.max(0, trailTick), k, styles[layer], 1.5, .45);
      trailTick = k;
    }
    ctx.fillStyle = "#101c29";
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = "#304051";
    ctx.lineWidth = 1;
    ctx.setLineDash([]);
    const [, , x1, y1] = data.bounds_cm;
    const pitch = Math.max(x1, y1) > 1600 ? 200 : 100;
    for (let x = 0; x <= x1; x += pitch) line(ctx, [24, project([x, 0])[1]], [w - 24, project([x, 0])[1]]);
    for (let y = 0; y <= y1; y += pitch) line(ctx, [project([0, y])[0], 24], [project([0, y])[0], h - 24]);
    ctx.drawImage(trail, 0, 0);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    for (const layer of active) trace(ctx, tracks[layer], start, k, styles[layer], layer === "gbp" ? 3.8 : 2.4, .94);
    if (actual) trace(ctx, reference.actual, start, k, [7, 6], 2.4, .85, "#fff");
    if ($("show-links").checked && tracks.gbp) {
      for (const [i, j, ...counts] of pairs) {
        const a = primary[i - 1][k], b = primary[j - 1][k];
        if (a === null || b === null) continue;
        const p = project(a), q = project(b);
        const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (!length) continue;
        counts.forEach((count, type) => {
          if (!count) return;
          const offset = (type - 1) * 5;
          const dx = (p[1] - q[1]) * offset / length, dy = (q[0] - p[0]) * offset / length;
          ctx.setLineDash(packetDashes[type]);
          ctx.strokeStyle = packetColors[type];
          ctx.lineWidth = Math.min(3.2, 1.5 + Math.log1p(count) / 3);
          line(ctx, [p[0] + dx, p[1] + dy], [q[0] + dx, q[1] + dy]);
        });
      }
    }
    ctx.setLineDash([]);
    const present = [];
    primary.forEach((path, i) => {
      if (path[k] === null) return;
      present.push(i + 1);
      let [x, y] = project(path[k]);
      if (actual) {
        const measured = reference.actual[i][k];
        const [u, v] = measured ? project(measured) : [x, y];
        const offset = 23 * markerScale;
        const labelX = x + (x < u ? -offset : offset);
        const labelY = y + (y < v ? -offset : offset);
        ctx.strokeStyle = colors[i];
        ctx.lineWidth = 2;
        line(ctx, [x, y], [labelX, labelY]);
        ctx.strokeStyle = "#fff";
        line(ctx, [x, y], [u, v]);
        ctx.beginPath();
        ctx.arc(x, y, 7 * markerScale, 0, Math.PI * 2);
        ctx.fillStyle = colors[i];
        ctx.fill();
        ctx.strokeStyle = "#101c29";
        ctx.stroke();
        x = labelX;
        y = labelY;
      }
      ctx.beginPath();
      ctx.arc(x, y, 10 * markerScale, 0, 2 * Math.PI);
      ctx.fillStyle = colors[i];
      ctx.fill();
      ctx.strokeStyle = "#101c29";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.font = `700 ${13 * markerScale}px system-ui`;
      ctx.fillStyle = "#0b111a";
      ctx.fillText(i + 1, x - 4 * markerScale, y + 4.5 * markerScale);
    });
    if (actual) reference.actual.forEach(path => {
      if (!path[k]) return;
      const [x, y] = project(path[k]);
      const r = 9 * markerScale;
      for (const [color, width] of [["#091422", 6], ["white", 3]]) {
        ctx.strokeStyle = color;
        ctx.lineWidth = width * markerScale;
        line(ctx, [x - r, y], [x + r, y]);
        line(ctx, [x, y - r], [x, y + r]);
      }
    });
    ctx.fillStyle = "#e9eff5";
    ctx.fillRect(26, h - 26, project([0, 100])[0] - project([0, 0])[0], 2);
    ctx.font = `600 ${16 * markerScale}px system-ui`;
    ctx.fillText("1 m", 26, h - 32);
    $("robots").textContent = present.length
      ? tr(`Robots with estimates: ${present.join(", ")}`, `Robot con stime: ${present.join(", ")}`)
      : tr("No robot poses available at this tick", "Nessuna posa disponibile a questo passo");
  }

  function renderLinks(pairs) {
    const counts = [0, 0, 0];
    for (const pair of pairs) pair.slice(2).forEach((n, i) => counts[i] += n);
    const total = counts.reduce((a, b) => a + b);
    ["delivered", "lost", "blocked"].forEach((key, i) => {
      $(`tick-${key}`).textContent = linkData ? fmt(counts[i]) : "—";
      $("traffic-bar").children[i].style.flexGrow = counts[i];
    });
    const status = detailsFailed ? tr("Link diagnostics could not be loaded.", "Dati dei collegamenti non disponibili.")
      : !linkData ? tr("Loading link diagnostics…", "Caricamento dei dati dei collegamenti…")
      : !total ? tr("No packet opportunities in this tick.", "Nessuna opportunità di invio in questo passo.") : "";
    if ($("link-status").textContent !== status) $("link-status").textContent = status;
    if (!$("link-rows").closest("details").open) return;
    $("link-rows").replaceChildren(...pairs.map(([i, j, ...numbers]) => {
      const row = document.createElement("tr");
      for (const [index, value] of [`${i} ↔ ${j}`, ...numbers.map(n => fmt(n))].entries()) {
        const cell = document.createElement(index ? "td" : "th");
        if (!index) cell.scope = "row";
        cell.textContent = value;
        row.append(cell);
      }
      return row;
    }));
  }

  function renderCalibration(k) {
    const plot = $("calibration");
    const graph = plot.getContext("2d");
    const [w, h] = [plot.width, plot.height];
    graph.fillStyle = "#101c29";
    graph.fillRect(0, 0, w, h);
    const value = calibrationData?.calibration[product.value][Number($("robot").value)][k];
    $("cal-values").textContent = !value
      ? tr("No supported calibration sample at this tick.", "Nessun campione di calibrazione supportato a questo passo.")
      : tr(`Sensor: (${fmt(value[0], 2)}; ${fmt(value[1], 2)}) cm, yaw ${fmt(value[2], 2)}°. Marker: (${fmt(value[3], 2)}; ${fmt(value[4], 2)}) cm.`,
        `Sensore: (${fmt(value[0], 2)}; ${fmt(value[1], 2)}) cm, yaw ${fmt(value[2], 2)}°. Marker: (${fmt(value[3], 2)}; ${fmt(value[4], 2)}) cm.`);
    const origin = [w / 2, h / 2];
    graph.strokeStyle = "#5c7086";
    graph.lineWidth = 1.5;
    line(graph, [22, origin[1]], [w - 24, origin[1]]);
    line(graph, [origin[0], 20], [origin[0], h - 20]);
    graph.font = "700 16px system-ui";
    graph.fillStyle = "#e9eff5";
    graph.fillText("+x", w - 24, origin[1] - 8);
    graph.fillText("+y", origin[0] + 8, 23);
    if (!value) return;
    const [sx, sy, yaw, mx, my] = value;
    const limit = Math.max(10, Math.ceil(Math.max(Math.abs(sx), Math.abs(sy), Math.abs(mx), Math.abs(my)) / 5) * 5);
    const scale = (h / 2 - 28) / limit;
    const p = [origin[0] + sx * scale, origin[1] - sy * scale];
    const m = [origin[0] + mx * scale, origin[1] - my * scale];
    const angle = -yaw * Math.PI / 180;
    const q = [p[0] + 27 * Math.cos(angle), p[1] + 27 * Math.sin(angle)];
    graph.fillStyle = packetColors[0];
    graph.strokeStyle = packetColors[0];
    graph.lineWidth = 3;
    line(graph, p, q);
    for (const offset of [-.65, .65]) line(graph, q, [q[0] - 9 * Math.cos(angle + offset), q[1] - 9 * Math.sin(angle + offset)]);
    graph.fillRect(p[0] - 4, p[1] - 4, 8, 8);
    graph.fillStyle = packetColors[1];
    graph.beginPath();
    graph.arc(...m, 5, 0, 2 * Math.PI);
    graph.fill();
    graph.fillStyle = "#e9eff5";
    graph.fillRect(18, h - 20, 5 * scale, 2);
    graph.fillText("5 cm", 18, h - 27);
  }

  function renderSteps(k) {
    const plot = $("steps");
    const graph = plot.getContext("2d");
    const [w, h] = [plot.width, plot.height];
    graph.fillStyle = "#101c29";
    graph.fillRect(0, 0, w, h);
    const samples = linkData?.step.slice(Math.max(0, k - 119), k + 1);
    if (!samples) {
      $("step-text").textContent = "—";
      return;
    }
    const max = Math.max(1e-8, ...samples);
    graph.strokeStyle = "#5c7086";
    graph.lineWidth = 1;
    line(graph, [14, h - 18], [w - 14, h - 18]);
    const points = samples.map((value, i) => [14 + i * (w - 28) / 119, h - 18 - value * (h - 38) / max]);
    graph.strokeStyle = packetColors[0];
    graph.lineWidth = 2;
    graph.beginPath();
    points.forEach(([x, y], i) => i ? graph.lineTo(x, y) : graph.moveTo(x, y));
    graph.stroke();
    graph.fillStyle = packetColors[0];
    graph.beginPath();
    graph.arc(...points.at(-1), 4, 0, 2 * Math.PI);
    graph.fill();
    $("step-text").textContent = tr(`At this tick: ${fmt(samples.at(-1), 5)} · chart peak: ${fmt(max === 1e-8 ? 0 : max, 5)}`,
      `A questo passo: ${fmt(samples.at(-1), 5)} · massimo del grafico: ${fmt(max === 1e-8 ? 0 : max, 5)}`);
  }

  function renderTime() {
    const k = time.valueAsNumber;
    const start = Math.max(0, k - data.window_poses + 1);
    const selected = data.cases[scenario.value][product.value];
    const pairs = linkData?.links[k] ?? [];
    drawMap(k, start, pairs);
    renderLinks(pairs);
    renderCalibration(k);
    renderSteps(k);
    const seconds = tick => `${fmt(tick * data.tick_s)} s`;
    $("time-label").textContent = `${seconds(k)} / ${seconds(data.frames - 1)}`;
    time.setAttribute("aria-valuetext", seconds(k));
    $("window").style.left = `${100 * start / data.frames}%`;
    $("window").style.width = `${100 * (k - start + 1) / data.frames}%`;
    $("cursor").style.left = `${100 * k / (data.frames - 1)}%`;
    const delay = selected.delay?.[k];
    let delivery = tr("Causal output at this tick, where supported.", "Stima causale a questo istante, se disponibile.");
    if (product.value === "lagged") {
      const age = delay && (delay[0] === delay[1] ? `${fmt(delay[0], 1)} s` : `${fmt(delay[0], 1)}–${fmt(delay[1], 1)} s`);
      delivery = age
        ? tr(`Finalized GBP emission delay here: ${age}.`, `Ritardo di emissione del GBP finalizzato qui: ${age}.`)
        : tr("No finalized GBP estimate at this tick.", "Nessuna stima GBP finalizzata a questo istante.");
    }
    $("window-label").textContent = tr(`Highlighted window: ${seconds(start)} to ${seconds(k)}. ${delivery}`,
      `Finestra evidenziata: da ${seconds(start)} a ${seconds(k)}. ${delivery}`);
  }

  function renderMetrics() {
    const {metrics: m} = data.cases[scenario.value][product.value];
    const central = data.cases["central-fit"][product.value].metrics;
    const local = data.cases["local-fit"][product.value].metrics;
    const measures = [
      ["ate", tr("GBP position ATE", "ATE di posizione GBP"), m.ate_m, "m", 3],
      ["central", tr("Central position ATE", "ATE di posizione centralizzato"), central.ate_m, "m", 3],
      ["local", tr("Local position ATE", "ATE di posizione locale"), local.ate_m, "m", 3],
      ["delta", tr("Paired change vs lossless", "Differenza appaiata rispetto a nessuna perdita"), m.delta_lossless_ate_m, "m", 3],
      ["heading", tr("GBP body-heading RMS", "RMS di orientamento del robot, GBP"), m.yaw_deg, "°", 2],
      ["sensor", tr("Sensor translation vs central", "Traslazione sensore rispetto al centralizzato"), m.central_sensor_cm, "cm", 2],
      ["yaw", tr("Sensor yaw vs central", "Orientamento sensore rispetto al centralizzato"), m.central_sensor_deg, "°", 2],
      ["marker", tr("Marker translation vs central", "Traslazione marker rispetto al centralizzato"), m.central_marker_cm, "cm", 2],
      ["sent", tr("Packets delivered", "Pacchetti consegnati"), m.sent, "", 0],
      ["exchange", tr("Completed exchanges / request opportunities", "Scambi completati / opportunità di richiesta"), m.exchange_fraction === null ? null : 100 * m.exchange_fraction, "%", 1],
      ["p95", tr("p95 GBP compute time per update", "Tempo di calcolo GBP p95 per aggiornamento"), m.p95_update_ms, "ms", 1],
      ["matched", tr("Matched robot-timestamps", "Istanze robot-tempo in comune"), m.paired_n, "", 0]
    ];
    $("metrics").replaceChildren(...measures.map(([id, label, value, unit, decimals]) => {
      const row = document.createElement("div");
      const term = document.createElement("dt");
      const definition = document.createElement("dd");
      term.textContent = label;
      definition.dataset.metric = id;
      definition.textContent = value === null ? "—" : `${id === "delta" && value > 0 ? "+" : ""}${fmt(value, decimals)}${unit ? ` ${unit}` : ""}`;
      row.append(term, definition);
      return row;
    }));
  }

  function renderView() {
    $("actual-key").hidden = view.value !== "truth";
    document.querySelector(".p14-legend").hidden = view.value === "truth";
    $("map-key").textContent = view.selectedOptions[0].textContent;
    $("show-links").disabled = !layers[view.value].includes("gbp");
    renderTime();
  }

  async function selectCalibration() {
    const token = ++calibrationSelection;
    const source = $("cal-source").value;
    calibrationData = null;
    renderCalibration(time.valueAsNumber);
    try {
      const value = await detail(source === "gbp" ? scenario.value : source);
      if (token !== calibrationSelection) return;
      calibrationData = value;
      renderCalibration(time.valueAsNumber);
    } catch {
      if (token === calibrationSelection) $("cal-values").textContent =
        tr("Calibration data could not be loaded.", "Dati di calibrazione non disponibili.");
    }
  }

  async function selectScenario() {
    const token = ++selection;
    linkData = null;
    detailsFailed = false;
    renderMetrics();
    renderView();
    void selectCalibration();
    try {
      const value = await detail(scenario.value);
      if (token !== selection) return;
      linkData = value;
      renderTime();
    } catch {
      if (token !== selection) return;
      detailsFailed = true;
      renderTime();
    }
  }

  function setPlaying(next) {
    playing = next;
    cancelAnimationFrame(animation);
    lastTime = null;
    elapsed = 0;
    $("play").textContent = next ? tr("Pause", "Pausa") : tr("Play", "Riproduci");
    if (next) animation = requestAnimationFrame(advance);
  }

  function advance(now) {
    if (!playing) return;
    if (lastTime !== null) elapsed += (now - lastTime) * Number(speed.value);
    lastTime = now;
    const ms = data.tick_s * 1000;
    const steps = Math.floor(elapsed / ms);
    if (steps) {
      elapsed -= steps * ms;
      time.value = Math.min(Number(time.max), time.valueAsNumber + steps);
      renderTime();
    }
    if (time.value === time.max) setPlaying(false);
    else animation = requestAnimationFrame(advance);
  }

  function reset() {
    setPlaying(false);
    sweep.value = "loss";
    product.value = "causal";
    view.value = "truth";
    speed.value = "20";
    $("show-links").checked = false;
    $("cal-source").value = "gbp";
    $("robot").value = "0";
    populate();
    time.value = 0;
    void selectScenario();
  }

  async function load() {
    [data, reference] = await Promise.all([pack("p14"), pack("p14-reference")]);
    if (Object.keys(data.fingerprints).some(key => reference.fingerprints[key] !== data.fingerprints[key]))
      throw new Error("Motion capture fingerprint mismatch");
    colors.forEach((color, i) => {
      const item = document.createElement("div");
      item.style.color = color;
      item.append("Robot " + (i + 1), document.createElement("strong"));
      $("errors").append(item);
    });
    if (!ctx || !ink || data.encoding !== "resetting-integer-deltas-v1") throw new Error("Replay unavailable");
    for (const condition of Object.values(data.cases)) {
      for (const value of Object.values(condition)) value.paths = value.paths.map(track => samples(track, 2));
    }
    time.max = data.frames - 1;
    const fp = data.fingerprints;
    $("fingerprint").textContent = tr(
      `Run fingerprint (source / data / settings): ${fp.source} / ${fp.data} / ${fp.settings}`,
      `Impronta del run (codice / dati / configurazione): ${fp.source} / ${fp.data} / ${fp.settings}`);
    populate();
    const focusExample = () => {
      setPlaying(false);
      sweep.value = "loss";
      populate();
      scenario.value = document.querySelector('input[name="loss14"]:checked').value;
      product.value = "causal";
      view.value = "truth";
      $("show-links").checked = false;
      time.value = Math.min(152, Number(time.max));
    };
    focusExample();
    document.getElementById("jump14").addEventListener("click", () => {
      focusExample();
      void selectScenario();
    });
    await selectScenario();
    sweep.addEventListener("change", () => { populate(); void selectScenario(); });
    scenario.addEventListener("change", selectScenario);
    product.addEventListener("change", () => { renderMetrics(); renderTime(); });
    view.addEventListener("change", renderView);
    $("show-links").addEventListener("change", renderTime);
    $("cal-source").addEventListener("change", selectCalibration);
    $("robot").addEventListener("change", () => renderCalibration(time.valueAsNumber));
    $("link-rows").closest("details").addEventListener("toggle", () => renderLinks(linkData?.links[time.valueAsNumber] ?? []));
    time.addEventListener("input", () => { setPlaying(false); renderTime(); });
    $("reset").addEventListener("click", reset);
    $("play").addEventListener("click", () => {
      if (!playing && time.value === time.max) {
        time.value = 0;
        renderTime();
      }
      setPlaying(!playing);
    });
    document.addEventListener("visibilitychange", () => { if (document.hidden) setPlaying(false); });
    $("static").hidden = true;
    $("interactive").hidden = false;
    renderTime();
  }

  load().catch(() => {
    $("status").textContent = tr("Interactive data unavailable. The static replay is shown below.",
      "Dati interattivi non disponibili. Di seguito la riproduzione statica.");
    $("status").hidden = false;
  });
})();
