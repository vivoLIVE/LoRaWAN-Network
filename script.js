//CONFIG
//This object stores all settings used by the dashboard.
//This settings need to be edited when connecting the visualisation to a real
const CONFIG = {
  // Broker
  TTN_BROKER:   "wss://eu1.cloud.thethings.network:8883/mqtt",
  TTN_USERNAME: "{app-id}@{tenant-id}",      
  TTN_API_KEY:  "",                 
  TTN_TOPIC:    "v3/{app-id}@{tenant-id}/devices/+/up",

  //The nodes are now loaded from JSON.
  //To add/remove nodes edit nodes.json.
  NODES_JSON: "nodes.json",
  NODES: [],
  NODE_MAP: {},

  //Demo: when credentials still hold placeholders, fire synthetic
  //THe uplinks so the visualisation looks alive during a dry run.
  DEMO_WHEN_UNCONFIGURED: true,
  DEMO_INTERVAL_MS: 5200,

  //animation pulse length
  PULSE_MS: 2400,
};

//This loads node and sensor definitions from nodes.json.
async function loadNodesFromJson() {
  try {
    const response = await fetch(CONFIG.NODES_JSON, { cache: "no-store" });
    if (!response.ok) throw new Error(`Could not load ${CONFIG.NODES_JSON}`);
    const data = await response.json();

    const loadedNodes = Array.isArray(data) ? data : data.nodes;
    if (!Array.isArray(loadedNodes) || loadedNodes.length === 0) {
      throw new Error("nodes.json must contain a non-empty nodes array");
    }

    CONFIG.NODES = loadedNodes;
    CONFIG.NODE_MAP = {};
    CONFIG.NODES.forEach((node, index) => {
      CONFIG.NODE_MAP[node.id] = index;
    });
  } catch (error) {
    console.error("Failed to load nodes.json:", error);

    //This is a safe fallback so the dashboard still opens if nodes.json is missing
    CONFIG.NODES = [
      {
        id: "node-1",
        label: "Node 1",
        sensors: [
          { key: "ec", name: "EC", unit: "mS/cm" },
          { key: "temp", name: "Temp", unit: "°C" },
          { key: "depth", name: "Depth", unit: "cm" }
        ]
      }
    ];
    CONFIG.NODE_MAP = { "node-1": 0 };
  }
}


//The main dashboard setup function
async function startDashboard() {
  await loadNodesFromJson();

//The diagram is drawn using a virtual 1920px-wide SVG canvas.
const W = 1920;
const NODE_START_Y = 165;
const NODE_GAP = 205;
const MIN_H = 1080;

//The height grows automatically when you add more nodes
const H = Math.max(MIN_H, NODE_START_Y + ((CONFIG.NODES.length - 1) * NODE_GAP) + 210);

function setPos(node, x, y) {
  node.style.left = `${(x / W) * 100}%`;
  node.style.top  = `${(y / H) * 100}%`;
}

//This is making the drawing area grow like a normal webpage
document.documentElement.style.setProperty('--diagram-h', `${H}px`);
document.getElementById('stage').style.minHeight = `${H}px`;
document.getElementById('svg').setAttribute('viewBox', `0 0 ${W} ${H}`);

//This convert each configured node into a screen position. All nodes are placed in a vertical column and spaced evenly.
const nodes = CONFIG.NODES.map((node, i) => ({
  x: 1030,
  y: NODE_START_Y + i * NODE_GAP
}));

//This is used to position the gateway so it stays visually balanced even when more nodes are added to nodes.json
const nodeCentreY = nodes.length
  ? (nodes[0].y + nodes[nodes.length - 1].y) / 2
  : 540;

//The gateway y-position is calculated below so it follows the node layout.
const cloud   = { x: 335, y: 250 };
const gateway = {
  x: 340,
  y: Math.max(nodeCentreY + 80, 470)
};

// 3 sensors per node arranged to the right of each node card.
const sensorOffsets = [255, 430, 605];
const sensors = []; // [{x,y, nodeIdx, sensorIdx}]
nodes.forEach((n, ni) => {
  sensorOffsets.forEach((dx, si) => {
    sensors.push({ x: n.x + dx, y: n.y, nodeIdx: ni, sensorIdx: si });
  });
});



//Render diagram
//The dashboard uses separate SVG groups for links, shapes and pulses the HTML labels are drawn on top in the labels container.
const svg      = document.getElementById('svg');
const linksG   = document.getElementById('links');
const shapesG  = document.getElementById('shapes');
const pulsesG  = document.getElementById('pulses');
const labelsEl = document.getElementById('labels');

//this function is making SVG shapes back to the dark theme after an animation ends
function forceSvgDarkMode() {
  const darkFill = '#0f1b2d';
  const cloudFill = '#10203a';
  const defaultStroke = 'rgba(180, 205, 240, 0.45)';

  document.querySelectorAll('#svg .shape:not(.active), #svg .shape-tint:not(.active), #svg .router-body:not(.active), #svg .cloud-card:not(.active)').forEach(elm => {
    elm.style.setProperty('fill', darkFill, 'important');
    elm.style.setProperty('stroke', defaultStroke, 'important');
  });

  document.querySelectorAll('#svg .cloud-fill:not(.active)').forEach(elm => {
    elm.style.setProperty('fill', cloudFill, 'important');
    elm.style.setProperty('stroke', '#3b82f6', 'important');
  });

  document.querySelectorAll('#svg .sensor-ec:not(.active)').forEach(elm => {
    elm.style.setProperty('fill', darkFill, 'important');
    elm.style.setProperty('stroke', '#63e86c', 'important');
  });
  document.querySelectorAll('#svg .sensor-temp:not(.active)').forEach(elm => {
    elm.style.setProperty('fill', darkFill, 'important');
    elm.style.setProperty('stroke', '#ff5a66', 'important');
  });
  document.querySelectorAll('#svg .sensor-depth:not(.active)').forEach(elm => {
    elm.style.setProperty('fill', darkFill, 'important');
    elm.style.setProperty('stroke', '#60a5fa', 'important');
  });
}

const SVG_NS = "http://www.w3.org/2000/svg";

//This function is for creating SVG elements
function el(tag, attrs={}, parent=null){
  const n = document.createElementNS(SVG_NS, tag);
  for (const [k,v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (parent) parent.appendChild(n);
  return n;
}

//LINKS
//This section draws the physical and wireless communication links which looks like:
// sensors to node to gateway and to TTN cloud

const wireEls = []; //This stores wire elements as wireEls[nodeIdx][sensorIdx].
nodes.forEach((n, ni) => {
  wireEls[ni] = [];
  for (let si=0; si<3; si++) {
    const s = sensors[ni*3 + si];
    // compact horizontal wiring from each side sensor into the node card
    const path = `M ${s.x - 28} ${s.y} L ${n.x + 92} ${n.y}`;
    const p = el('path', { d: path, class: 'wire' }, linksG);
    wireEls[ni].push(p);
  }
});

//the each node gets its own path so the correct link can pulse on uplink.
const rfEls = []; // per-node
nodes.forEach((n, ni) => {
  const group = el('g', { 'data-rf': ni }, linksG);
  //the RF path from node column into the gateway
  const sx = n.x - 100, sy = n.y;
  const ex = gateway.x + 100;
  const ey = gateway.y + (ni - ((nodes.length - 1) / 2)) * 72;
  const mx = (sx + ex)/2;
  const d = `M ${sx} ${sy} C ${mx} ${sy}, ${mx} ${ey}, ${ex} ${ey}`;
  const path = el('path', { d, class: 'rf-path' }, group);

  //the RF arcs at node end (radiating up)
  const arcN = el('g', { transform: `translate(${sx},${sy})` }, group);
  for (let r=10; r<=22; r+=6) {
    el('path', { d: `M ${-r} 4 A ${r} ${r} 0 0 1 ${r} 4`, class: 'rf-arc' }, arcN);
  }
  //The gateway already has one Wi‑Fi/router icon so repeated arcs beside every incoming link create visual clutter and overlapping graphics.
  const arcG = el('g', { transform: `translate(${ex},${ey})`, class: 'rf-gateway-hidden' }, group);

  rfEls.push({ group, path, arcN, arcG, sx, sy, ex, ey });
});

//The gateway to cloud IP backhaul curved out to the right so it clears the gateway and cloud labels
const ipStart = { x: gateway.x, y: gateway.y - 140 };
const ipEnd   = { x: cloud.x,   y: cloud.y + 62 };
const ipLink = el('path', {
  d: `M ${ipStart.x} ${ipStart.y} L ${ipEnd.x} ${ipEnd.y}`,
  class: 'ip-path',
  'marker-end': 'url(#ipArrow)'
}, linksG);


//SHAPES
//This function adds a different icon depending on the sensor type. 
function addSensorGlyph(parent, cfg) {
  const key = (cfg.key + ' ' + cfg.name).toLowerCase();
  if (key.includes('temp')) {
    //the thermometer icon
    el('line', { x1: 0, y1: -12, x2: 0, y2: 7, class: 'sensor-icon-temp', 'stroke-width': 4, 'stroke-linecap': 'round' }, parent);
    el('circle', { cx: 0, cy: 10, r: 6, class: 'sensor-icon-temp-fill' }, parent);
    el('line', { x1: 8, y1: -8, x2: 13, y2: -8, class: 'sensor-tick' }, parent);
    el('line', { x1: 8, y1: 0, x2: 13, y2: 0, class: 'sensor-tick' }, parent);
  } else if (key.includes('depth')) {
    //The water depth ruler icon
    el('path', { d: 'M -12 9 C -5 4, 5 14, 12 8', class: 'sensor-icon-depth' }, parent);
    el('line', { x1: 0, y1: -14, x2: 0, y2: 9, class: 'sensor-icon-depth' }, parent);
    for (const y of [-10, -4, 2]) el('line', { x1: 0, y1: y, x2: 8, y2: y, class: 'sensor-icon-depth tick' }, parent);
  } else {
    //The EC / water conductivity icon droplet and small conductivity leaves
    el('path', { d: 'M -6 7 C -9 0 0 -14 0 -14 C 0 -14 9 0 6 7 A 7 7 0 0 1 -6 7 Z', class: 'sensor-icon-ec' }, parent);
    el('path', { d: 'M 6 6 C 12 0 17 1 18 -6 C 12 -4 9 -1 6 6 Z', class: 'sensor-icon-ec-leaf' }, parent);
    el('path', { d: 'M 5 12 C 11 13 14 10 18 5 C 12 5 8 7 5 12 Z', class: 'sensor-icon-ec-leaf' }, parent);
  }
}

//the sensors larger circular badges with meaningful icons
const sensorEls = sensors.map((s, idx) => {
  const ni = s.nodeIdx;
  const si = s.sensorIdx;
  const cfg = CONFIG.NODES[ni].sensors[si];
  const g = el('g', { transform: `translate(${s.x},${s.y})` }, shapesG);
  const circle = el('circle', { cx: 0, cy: 0, r: 32, class: `shape sensor-badge sensor-${cfg.key}` }, g);
  addSensorGlyph(g, cfg);
  return { g, shape: circle };
});

//The nodes rounded rect cards
const nodeEls = nodes.map((n, ni) => {
  const g = el('g', { transform: `translate(${n.x},${n.y})` }, shapesG);
  const rect = el('rect', { x: -120, y: -46, width: 240, height: 92, rx: 18, ry: 18, class: 'shape shape-tint' }, g);
  //little circuit dot decor
  el('circle', { cx: -88, cy: -16, r: 2.5, fill: '#9aa1b3' }, g);
  el('circle', { cx: -88, cy:   0, r: 2.5, fill: '#9aa1b3' }, g);
  el('circle', { cx: -88, cy:  16, r: 2.5, fill: '#9aa1b3' }, g);
  return { g, shape: rect };
});

//THe gateway router icon with antennas and LEDs
const gatewayG = el('g', { transform: `translate(${gateway.x},${gateway.y})` }, shapesG);
// antennas behind the router
el('line', { x1: -58, y1: -30, x2: -58, y2: -92, class: 'router-ant' }, gatewayG);
el('line', { x1: 58, y1: -30, x2: 58, y2: -92, class: 'router-ant' }, gatewayG);
el('line', { x1: -58, y1: -92, x2: -58, y2: -118, class: 'router-ant-glow' }, gatewayG);
el('line', { x1: 58, y1: -92, x2: 58, y2: -118, class: 'router-ant-glow' }, gatewayG);
const gatewayShape = el('rect', { x: -86, y: -30, width: 172, height: 56, rx: 8, ry: 8, class: 'shape router-body' }, gatewayG);
el('circle', { cx: -60, cy: -2, r: 3.5, class: 'router-led' }, gatewayG);
el('circle', { cx: -44, cy: -2, r: 3.5, class: 'router-led' }, gatewayG);
el('line', { x1: 36, y1: -8, x2: 66, y2: -8, class: 'router-slot' }, gatewayG);
el('line', { x1: 52, y1: -3, x2: 70, y2: -3, class: 'router-slot soft' }, gatewayG);
// Wi-Fi mark above router
el('path', { d: 'M -22 -58 A 32 32 0 0 1 22 -58', class: 'wifi-mark' }, gatewayG);
el('path', { d: 'M -14 -49 A 21 21 0 0 1 14 -49', class: 'wifi-mark' }, gatewayG);
el('path', { d: 'M -7 -40 A 10 10 0 0 1 7 -40', class: 'wifi-mark' }, gatewayG);
el('circle', { cx: 0, cy: -34, r: 3, class: 'wifi-dot' }, gatewayG);

//Cloud
const cloudG = el('g', { transform: `translate(${cloud.x},${cloud.y})` }, shapesG);
//glass card around cloud
el('rect', { x: -155, y: -105, width: 310, height: 215, rx: 18, ry: 18, class: 'cloud-card' }, cloudG);
// composed circles and bottom rect
const cloudPath = "M -80 40  C -110 40, -110 4, -78 4  C -78 -26, -30 -30, -16 -10  C -4 -30, 40 -28, 50 -6  C 86 -6, 90 38, 60 40  Z";
const cloudShape = el('path', { d: cloudPath, class: 'cloud-fill' }, cloudG);


//LABELS
//The sensor labels show sensor name, latest value and unit.
const sensorLabelEls = []; //by ni,si
nodes.forEach((n, ni) => {
  sensorLabelEls[ni] = [];
  for (let si=0; si<3; si++) {
    const s = sensors[ni*3 + si];
    const cfg = CONFIG.NODES[ni].sensors[si];
    const d = document.createElement('div');
    d.className = 'sensor-label';
    setPos(d, s.x, s.y + 40);
    d.innerHTML = `<div class="k">${cfg.name}</div><div class="v"><span data-v>—</span><span class="u">${cfg.unit}</span></div>`;
    labelsEl.appendChild(d);
    sensorLabelEls[ni].push(d);
  }
});

//THe node cards above each node rect
const nodeLabelEls = nodes.map((n, ni) => {
  //Top label
  const top = document.createElement('div');
  top.className = 'label';
  setPos(top, n.x, n.y - 8);
  top.innerHTML = `<div class="name">${CONFIG.NODES[ni].label}</div>
                   <div class="sub">${CONFIG.NODES[ni].id}</div>`;
  labelsEl.appendChild(top);

  //the Belowcard last seen
  const meta = document.createElement('div');
  meta.className = 'node-card';
  setPos(meta, n.x, n.y + 72);
  meta.innerHTML = `<div class="row"><span data-seen>last seen —</span><span data-uc>0 uplinks</span></div>`;
  labelsEl.appendChild(meta);

  return { top, meta };
});

//Gateway label
{
  const g = document.createElement('div');
  g.className = 'label';
  setPos(g, gateway.x, gateway.y + 82);
  g.innerHTML = `<div class="name">Gateway</div>`;
  labelsEl.appendChild(g);
}
//Cloud label
{
  const g = document.createElement('div');
  g.className = 'label';
  setPos(g, cloud.x, cloud.y - 70);
  g.innerHTML = `<div class="name">TTN · Cloud Server</div>`;
  labelsEl.appendChild(g);
}

forceSvgDarkMode();


//STATE
//This object stores live values, connection state, uplink counts and last-seen timestamps
const state = {
  uplinkCount: 0,
  perNode: nodes.map(() => ({ lastSeen: null, count: 0, values: [null,null,null] })),
  rssi: null, snr: null,
  connection: 'connecting',
};
const activeElInit = document.getElementById('activeNodes');
if (activeElInit) activeElInit.textContent = `Active nodes: 0/${CONFIG.NODES.length}`;

//A status pill
const pill = document.getElementById('statusPill');
const pillText = document.getElementById('statusText');

//This function updates the connection status pill shown in the page header
function setStatus(s, text) {
  state.connection = s;
  pill.dataset.state = s;
  pillText.textContent = text;
}
setStatus('connecting', 'connecting…');

document.getElementById('brokerLine').textContent =
  'Bangor University Rice Monitoring Network';
document.getElementById('appLine').style.display = 'none';


//Last seen counter this function converts a timestamp into a human readable "last seen" string
function fmtAgo(ts) {
  if (!ts) return 'last seen —';
  const s = Math.max(0, Math.round((Date.now() - ts)/1000));
  if (s < 60)   return `last seen ${s}s ago`;
  if (s < 3600) return `last seen ${Math.floor(s/60)}m ${s%60}s ago`;
  return `last seen ${Math.floor(s/3600)}h ago`;
}
//This refreshs all "last seen" labels once per second
setInterval(() => {
  nodeLabelEls.forEach((labels, ni) => {
    labels.meta.querySelector('[data-seen]').textContent = fmtAgo(state.perNode[ni].lastSeen);
  });
}, 1000);


//ANIMATION
//These functions create the visual uplink animation that moves from sensors to node, node to gateway and gateway to cloud.
function flash(el, durMs=900) {
  el.classList.add('active');
  setTimeout(() => { el.classList.remove('active'); forceSvgDarkMode(); }, durMs);
}
function flashLabel(node, dur=900) {
  node.classList.add('active');
  setTimeout(() => node.classList.remove('active'), dur);
}

//This moves a glowing dot along an SVG path
function pulseAlong(pathEl, { dur = 1200, color = "var(--active)" } = {}) {
  const len = pathEl.getTotalLength();

  const dot = el('circle', {
    r: 10,
    fill: color,
    class: 'pulse-dot'
  }, pulsesG);

  const glow = el('circle', {
    r: 18,
    fill: color,
    opacity: 0.25,
    class: 'pulse-glow'
  }, pulsesG);

  const t0 = performance.now();

  function frame(t) {
    const k = Math.min(1, (t - t0) / dur);
    const p = pathEl.getPointAtLength(len * k);

    dot.setAttribute('cx', p.x);
    dot.setAttribute('cy', p.y);

    glow.setAttribute('cx', p.x);
    glow.setAttribute('cy', p.y);

    if (k < 1) {
      requestAnimationFrame(frame);
    } else {
      dot.remove();
      glow.remove();
    }
  }

  requestAnimationFrame(frame);
}

//This creates expanding rings to represent wireless transmission
function rfRipple(cx, cy, color="var(--active)") {
  //emanate 3 expanding arcs
  for (let i=0;i<3;i++){
    setTimeout(() => {
      const r0 = 6;
      const ring = el('circle', { cx, cy, r: r0, fill:'none', stroke: color, 'stroke-width': 2, opacity: 0.85 }, pulsesG);
      const t0 = performance.now();
      const dur = 900;
      function frame(t) {
        const k = Math.min(1, (t-t0)/dur);
        ring.setAttribute('r', r0 + k * 60);
        ring.setAttribute('opacity', 0.85 * (1 - k));
        if (k < 1) requestAnimationFrame(frame); else ring.remove();
      }
      requestAnimationFrame(frame);
    }, i * 180);
  }
}

//this function runs the full animation sequence for one node uplink. The sequence is timed with setTimeout calls so each stage happens in order
function runPulse(nodeIdx) {
  //1. flash 3 sensors of this node and their values
  for (let si=0; si<3; si++) {
    const idx = nodeIdx*3 + si;
    flash(sensorEls[idx].shape, 1200);
    const vWrap = sensorLabelEls[nodeIdx][si].querySelector('.v');
    vWrap.classList.add('active');
    setTimeout(() => vWrap.classList.remove('active'), 1200);
  }

  //2. pulse along wires sensor to node after small delay
  setTimeout(() => {
    for (let si=0; si<3; si++) {
      const wire = wireEls[nodeIdx][si];
      wire.classList.add('active');
      pulseAlong(wire, { dur: 420 });
      setTimeout(() => wire.classList.remove('active'), 900);
    }
  }, 180);

  //3. flash node
  setTimeout(() => {
    flash(nodeEls[nodeIdx].shape, 1100);
    flashLabel(nodeLabelEls[nodeIdx].top, 1100);
  }, 600);

  //4. RF link visual ping from node to gateway
setTimeout(() => {
  const rf = rfEls[nodeIdx];

  rf.path.classList.add('active');
  rf.arcN.classList.add('active');

  //The ripple at node
  rfRipple(rf.sx, rf.sy);

  //this is moving pulse along dashed line
  pulseAlong(rf.path, {
    dur: 900,
    color: "var(--active)"
  });

  //the ripple when arriving at gateway
  setTimeout(() => {
    rfRipple(rf.ex, rf.ey);
  }, 900);

  //cleanup
  setTimeout(() => {
    rf.path.classList.remove('active');
    rf.arcN.classList.remove('active');
  }, 1500);

}, 850);

  //5. flash gateway
  setTimeout(() => {
    flash(gatewayShape, 1100);
    document.querySelectorAll('.router-ant, .router-ant-glow, .wifi-mark, .wifi-dot').forEach(a => { a.classList.add('active'); setTimeout(()=>a.classList.remove('active'), 1100); });
  }, 1500);

  //6. IP backhaul pulse and cloud flash
  setTimeout(() => {
    ipLink.classList.add('active');
    ipLink.setAttribute('marker-end', 'url(#ipArrowActive)');
    pulseAlong(ipLink, { dur: 600 });
    setTimeout(() => {
      ipLink.classList.remove('active');
      ipLink.setAttribute('marker-end', 'url(#ipArrow)');
    }, 1100);
  }, 1750);

  setTimeout(() => flash(cloudShape, 1100), 2250);
}


//HANDLE UPLINK
//This section processes incoming data, updates displayed values, records statistics and starts the visual pulse animation.
function applyUplink(deviceId, payload, rssi, snr) {
  try {
    let nodeIdx = CONFIG.NODES.findIndex(n => n.id === deviceId);
    if (nodeIdx < 0) nodeIdx = CONFIG.NODE_MAP[deviceId];
    if (nodeIdx == null || nodeIdx < 0 || !CONFIG.NODES[nodeIdx]) {
      console.warn('Unknown device_id:', deviceId);
      return;
    }

    //values
    const sensors = CONFIG.NODES[nodeIdx].sensors;
    sensors.forEach((s, si) => {
      let v = payload && payload[s.key];
      if (v === undefined || v === null) v = '—';
      else if (typeof v === 'number') v = (Math.abs(v) >= 100) ? v.toFixed(0) : v.toFixed(1);
      state.perNode[nodeIdx].values[si] = v;
      const el = sensorLabelEls[nodeIdx][si].querySelector('[data-v]');
      el.textContent = v;
    });

    //bookkeeping
    state.perNode[nodeIdx].lastSeen = Date.now();
    state.perNode[nodeIdx].count++;
    nodeLabelEls[nodeIdx].meta.querySelector('[data-uc]').textContent =
      `${state.perNode[nodeIdx].count} uplink${state.perNode[nodeIdx].count===1?'':'s'}`;
    nodeLabelEls[nodeIdx].meta.querySelector('[data-seen]').textContent = fmtAgo(state.perNode[nodeIdx].lastSeen);

    state.uplinkCount++;
    document.getElementById('captionMeta').textContent =
      `Total uplinks received: ${state.uplinkCount}`;

    const activeCount = state.perNode.filter(n => n.lastSeen).length;
    const activeEl = document.getElementById('activeNodes');
    if (activeEl) activeEl.textContent = `Active nodes: ${activeCount}/${CONFIG.NODES.length}`;

    //The RSSI / SNR
    const rssiEl = document.getElementById('rssi');
    const snrEl = document.getElementById('snr');

    if (typeof rssi === 'number') {
      state.rssi = rssi;
      if (rssiEl) rssiEl.textContent = rssi.toFixed(0);
    }

    if (typeof snr === 'number') {
      state.snr = snr;
      if (snrEl) snrEl.textContent = snr.toFixed(1);
    }

    runPulse(nodeIdx);
  } catch (e) {
    console.error('applyUplink error', e);
  }
}


//This function parses the TTN MQTT message and extracts the fields needed by the UI.
function handleMqttMessage(topic, message) {
  try {
    const obj = JSON.parse(message.toString());
    const deviceId = obj?.end_device_ids?.device_id;
    const decoded  = obj?.uplink_message?.decoded_payload || {};
    const rxmd     = obj?.uplink_message?.rx_metadata?.[0] || {};
    applyUplink(deviceId, decoded, rxmd.rssi, rxmd.snr);
  } catch (e) {
    console.error('Bad uplink payload:', e);
  }
}


//MQTT cinnection and reconnect logic
const isPlaceholderCreds =
  CONFIG.TTN_USERNAME.includes('{app-id}') ||
  CONFIG.TTN_API_KEY.startsWith('NNSXS....');

let client = null;
let backoff = 1000;
let retryTimer = null;
let retryCountdownTimer = null;

//This function shows a countdown before the next manual reconnect attempt
function setRetryCountdown(ms) {
  let remaining = Math.ceil(ms/1000);
  clearInterval(retryCountdownTimer);
  setStatus('disconnected', `disconnected · retry in ${remaining}s`);
  retryCountdownTimer = setInterval(() => {
    remaining = Math.max(0, remaining - 1);
    if (state.connection === 'disconnected')
      pillText.textContent = `disconnected · retry in ${remaining}s`;
    if (remaining <= 0) clearInterval(retryCountdownTimer);
  }, 1000);
}

//THis function opens the MQTT connection to TTN and subscribes to uplink messages
function connectMqtt() {
  setStatus('connecting', 'connecting…');
  try {
    client = mqtt.connect(CONFIG.TTN_BROKER, {
      username: CONFIG.TTN_USERNAME,
      password: CONFIG.TTN_API_KEY,
      clean: true,
      reconnectPeriod: 0,
      connectTimeout: 8000,
      protocolVersion: 4,
    });
  } catch (e) {
    console.error('mqtt.connect threw', e);
    scheduleReconnect();
    return;
  }

  client.on('connect', () => {
    backoff = 1000;
    setStatus('connected', 'MQTT connected');
    client.subscribe(CONFIG.TTN_TOPIC, (err) => {
      if (err) console.error('subscribe failed', err);
    });
  });
  client.on('reconnect', () => setStatus('connecting', 'reconnecting…'));
  client.on('error', (err) => {
    console.error('mqtt error', err && err.message);
  });
  client.on('close', () => {
    if (state.connection !== 'connecting') scheduleReconnect();
  });
  client.on('offline', () => scheduleReconnect());
  client.on('message', handleMqttMessage);
}

//this schedules a reconnect using exponential backoff and the wait time doubles after each failed attempt up to 30 seconds
function scheduleReconnect() {
  if (retryTimer) return;
  setRetryCountdown(backoff);
  retryTimer = setTimeout(() => {
    retryTimer = null;
    try { client && client.end(true); } catch(e) {}
    backoff = Math.min(30000, backoff * 2);
    connectMqtt();
  }, backoff);
}

if (isPlaceholderCreds && CONFIG.DEMO_WHEN_UNCONFIGURED) {
  console.info('TTN credentials are placeholders — running in DEMO mode.');
  setStatus('connecting', 'demo mode · no credentials set');
  startDemo();
} else {
  connectMqtt();
}


//DEMO MODE
//This demo mode generates fake uplinks when TTN credentials are not set. This allows the dashboard animation and layout to be tested without real LoRaWAN devices or a live MQTT connection
function startDemo() {
  //After the 1.2s pretend we connected
  setTimeout(() => setStatus('connected', 'demo · synthetic uplinks'), 1200);

  function rand(min, max) { return min + Math.random() * (max - min); }
  function fakeUplink() {
    const idx = Math.floor(Math.random() * CONFIG.NODES.length);
    const deviceId = CONFIG.NODES[idx].id;
    const payload = {
      ec:    rand(0.8, 3.2),
      temp:  rand(14, 24),
      depth: rand(8, 65),
    };
    const rssi = -Math.round(rand(72, 108));
    const snr  = rand(-3, 10);
    applyUplink(deviceId, payload, rssi, snr);
  }
  //First one quickly
  setTimeout(fakeUplink, 1800);
  setInterval(fakeUplink, CONFIG.DEMO_INTERVAL_MS);
  //The occasional staggered second uplink
  setInterval(() => { if (Math.random() < 0.5) setTimeout(fakeUplink, 700); }, CONFIG.DEMO_INTERVAL_MS);
}
}

//This starts the dashboard once the script has loaded
startDashboard();
