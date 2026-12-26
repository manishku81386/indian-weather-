const $ = id => document.getElementById(id);
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
};
let unit = store.get("unit", "C"), favs = store.get("favs", []), recent = store.get("recent", []);
let data = null, loc = null, map, marker, weatherSeq = 0, searchSeq = 0, timer, items = [], active = -1;

function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
const status = msg => $("status").textContent = msg;
const has = v => v !== null && v !== undefined;
const deg = c => has(c) ? Math.round(unit === "C" ? c : c * 9 / 5 + 32) + "°" : "–";
const val = (v, suffix = "") => has(v) ? v + suffix : "–";
const same = (a, b) => Math.abs(a.latitude - b.latitude) < .001 && Math.abs(a.longitude - b.longitude) < .001;
const plain = s => (s || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

function info(code, isDay = 1) {
  if (code === 0) return [isDay ? "☀️" : "🌙", "Clear sky", "clear"];
  if (code <= 2) return [isDay ? "⛅" : "☁️", "Partly cloudy", "clear"];
  if (code === 3) return ["☁️", "Cloudy", "cloud"];
  if (code <= 48) return ["🌫️", "Fog", "cloud"];
  if (code <= 67 || (code >= 80 && code <= 82)) return ["🌧️", "Rain", "rain"];
  if (code <= 86) return ["❄️", "Snow", "snow"];
  return ["⛈️", "Thunderstorm", "rain"];
}

async function api(url) {
  const res = await fetch(url);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "No response from the server");
  return body;
}

async function show(place) {
  const seq = ++weatherSeq;
  status("Loading weather…");
  const params = new URLSearchParams({
    latitude: place.latitude, longitude: place.longitude,
    name: place.name, state: place.state || ""
  });
  try {
    const result = await api("/api/weather?" + params);
    if (seq !== weatherSeq) return;          // ignore stale responses
    data = result;
    loc = {name: place.name, state: place.state || "", latitude: +place.latitude, longitude: +place.longitude};
    recent = [loc, ...recent.filter(r => !same(r, loc))].slice(0, 5);
    store.set("recent", recent); store.set("last", loc);
    status("");
    render(); chips();
  } catch (e) {
    if (seq === weatherSeq) status("⚠️ " + e.message);
  }
}

function tip(d) {
  const code = d.weather_code, rain = d.daily.precipitation_probability_max[0];
  if (code >= 95) return "⚡ Thunderstorms around. It is safer to stay indoors.";
  if (info(code)[2] === "rain" || rain >= 60) return "☔ Carry an umbrella today.";
  if (d.air && d.air.us_aqi > 150) return "😷 Air quality is poor. Wear a mask outdoors.";
  if (d.feels_like >= 40) return "🥵 Very hot. Stay hydrated.";
  if (d.feels_like <= 12) return "🧥 It is cold. Wear a jacket.";
  if (d.daily.uv_index_max[0] >= 8) return "🧴 Strong sun. Use sunscreen.";
  return "😎 A good day to be outdoors.";
}

function aqiText(a) {
  if (!a || !has(a.us_aqi)) return "–";
  const v = a.us_aqi;
  const label = v <= 50 ? "Good" : v <= 100 ? "Moderate" : v <= 150 ? "Unhealthy for sensitive groups"
    : v <= 200 ? "Unhealthy" : v <= 300 ? "Very unhealthy" : "Hazardous";
  return `${v} · ${label}`;
}

function render() {
  const d = data, [icon, desc, sky] = info(d.weather_code, d.is_day);
  $("main").hidden = false;
  const skies = {clear: d.is_day ? ["#1d4ed8", "#0b1026"] : ["#312e81", "#070a18"],
    cloud: ["#334155", "#0b1026"], rain: ["#0f766e", "#0b1026"], snow: ["#4f6d8f", "#111a36"]};
  const light = document.body.classList.contains("light");
  document.body.style.setProperty("--sky1", light ? "#dbeafe" : skies[sky][0]);
  document.body.style.setProperty("--sky2", light ? "#f5f7fb" : skies[sky][1]);

  $("city").textContent = d.city;
  $("sub").textContent = [d.state, "Updated " + d.time.slice(11)].filter(Boolean).join(" · ");
  $("temp").textContent = deg(d.temperature);
  $("icon").textContent = icon;
  $("desc").textContent = desc;
  $("feels").textContent = `Feels like ${deg(d.feels_like)} · High ${deg(d.daily.temperature_2m_max[0])} / Low ${deg(d.daily.temperature_2m_min[0])}`;
  $("tip").textContent = tip(d);
  $("fav").textContent = favs.some(f => same(f, loc)) ? "★ Saved" : "☆ Save";

  let start = d.hourly.time.findIndex(t => t.slice(0, 13) >= d.time.slice(0, 13));
  if (start < 0) start = 0;
  const vis = d.hourly.visibility[start];
  const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  const dir = has(d.wind_direction) ? " " + dirs[Math.round(d.wind_direction / 45) % 8] : "";
  const stats = [
    ["💧 Humidity", val(d.humidity, "%")], ["💨 Wind", val(d.wind_speed, " km/h") + dir],
    ["🌬️ Air quality (US AQI)", aqiText(d.air)], ["😶‍🌫️ PM2.5 / PM10", d.air ? `${val(d.air.pm2_5)} / ${val(d.air.pm10)}` : "–"],
    ["🔆 UV (max)", val(d.daily.uv_index_max[0])], ["☔ Rain chance", val(d.daily.precipitation_probability_max[0], "%")],
    ["🌅 Sunrise", d.daily.sunrise[0].slice(11)], ["🌇 Sunset", d.daily.sunset[0].slice(11)],
    ["🧭 Pressure", has(d.pressure) ? Math.round(d.pressure) + " hPa" : "–"],
    ["👁️ Visibility", has(vis) ? (vis / 1000).toFixed(1) + " km" : "–"]
  ];
  $("stats").replaceChildren(...stats.map(([k, v]) => {
    const box = el("div", undefined, "stat"); box.append(el("span", k), el("b", v)); return box;
  }));

  chart(start);

  $("days").replaceChildren(...d.daily.time.map((t, i) => {
    const row = el("div", undefined, "day");
    const rain = d.daily.precipitation_probability_max[i];
    row.append(
      el("span", i ? new Date(t + "T00:00").toLocaleDateString("en-IN", {weekday: "short", day: "numeric"}) : "Today"),
      el("span", info(d.daily.weather_code[i])[0]),
      el("span", has(rain) ? "💧" + rain + "%" : "", "muted"),
      el("em", `${deg(d.daily.temperature_2m_max[i])} / ${deg(d.daily.temperature_2m_min[i])}`));
    return row;
  }));

  drawMap();
}

function chart(start) {
  const h = data.hourly, temps = h.temperature_2m.slice(start, start + 24);
  const known = temps.filter(has), min = Math.min(...known), max = Math.max(...known);
  const x = i => 25 + i * 50, y = t => 95 - (t - min) / (max - min || 1) * 55;
  const svg = $("chart");
  const node = (tag, attrs, text) => {
    const n = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (text !== undefined) n.textContent = text;
    svg.append(n);
  };
  svg.replaceChildren();
  node("polyline", {fill: "none", stroke: "var(--accent)", "stroke-width": 3,
    points: temps.map((t, i) => has(t) ? `${x(i)},${y(t)}` : "").join(" ")});
  temps.forEach((t, i) => {
    const j = start + i;
    if (has(t)) {
      node("circle", {cx: x(i), cy: y(t), r: 3, fill: "var(--accent)"});
      node("text", {x: x(i), y: y(t) - 10}, deg(t));
    }
    node("text", {x: x(i), y: 122}, info(h.weather_code[j], h.is_day[j])[0]);
    node("text", {x: x(i), y: 142}, i ? h.time[j].slice(11) : "Now");
    node("text", {x: x(i), y: 162}, has(h.precipitation_probability[j]) ? h.precipitation_probability[j] + "%" : "");
  });
}

function drawMap() {
  if (!window.L) { $("map").textContent = "Map could not load. Check your internet connection."; return; }
  const at = [loc.latitude, loc.longitude];
  if (!map) {
    map = L.map("map").setView(at, 10);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {maxZoom: 18, attribution: "© OpenStreetMap"}).addTo(map);
    marker = L.marker(at).addTo(map);
    map.on("click", e => {
      const p = e.latlng.wrap();
      show({name: `${p.lat.toFixed(3)}, ${p.lng.toFixed(3)}`, latitude: p.lat, longitude: p.lng});
    });
  }
  marker.setLatLng(at);
  map.setView(at);
  map.invalidateSize();
}

function chips() {
  const fill = (id, label, list) => $(id).replaceChildren(
    ...(list.length ? [el("span", label, "muted")] : []),
    ...list.map(p => { const b = el("button", p.name); b.onclick = () => show(p); return b; }));
  fill("favs", "★ Favourites", favs);
  fill("recent", "🕘 Recent", recent);
}

/* Search */
function closeResults() { $("results").hidden = true; active = -1; }
function pick(item) { closeResults(); $("q").value = item.name; show(item); }

$("q").oninput = () => {
  clearTimeout(timer);
  const q = $("q").value.trim(), seq = ++searchSeq;
  items = []; closeResults();
  if (q.length < 2) return status("");
  timer = setTimeout(async () => {
    try {
      const found = await api("/api/search?q=" + encodeURIComponent(q));
      if (seq !== searchSeq) return;
      items = found;
      status(found.length ? "" : "No matching location found.");
      $("results").replaceChildren(...found.map(item => {
        const li = el("li", item.name);
        li.append(el("small", [item.district, item.state].filter(Boolean).join(", ")));
        li.onclick = () => pick(item);
        return li;
      }));
      $("results").hidden = !found.length;
    } catch (e) { if (seq === searchSeq) status("⚠️ " + e.message); }
  }, 350);
};
$("q").onkeydown = e => {
  if (e.key === "Escape") return closeResults();
  if (!items.length) return;
  if (e.key === "Enter") { e.preventDefault(); return pick(items[Math.max(active, 0)]); }
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  e.preventDefault();
  $("results").hidden = false;
  active = (active + (e.key === "ArrowDown" ? 1 : active < 0 ? 0 : -1) + items.length) % items.length;
  [...$("results").children].forEach((li, i) => li.classList.toggle("active", i === active));
  $("results").children[active].scrollIntoView({block: "nearest"});
};
document.addEventListener("click", e => { if (!e.target.closest(".search")) closeResults(); });

/* Dropdowns */
function options(id, label, list, value) {
  $(id).replaceChildren(new Option(label, ""), ...list.map((x, i) => new Option(x.name, value(x, i))));
  $(id).disabled = !list.length;
}
let places = [];
$("state").onchange = async () => {
  const code = $("state").value;
  options("district", "Select district", [], d => d.code);
  options("place", "Select city / place", [], (p, i) => i);
  if (!code) return;
  try {
    const list = await api("/api/districts?state=" + code);
    if ($("state").value === code) options("district", "Select district", list, d => d.code);
  } catch (e) { status("⚠️ " + e.message); }
};
$("district").onchange = async () => {
  const state = $("state").value, district = $("district").value;
  options("place", "Select city / place", [], (p, i) => i);
  if (!district) return;
  const stateName = $("state").selectedOptions[0].text;
  const districtName = $("district").selectedOptions[0].text.replace(/^District | (district|District|Division)$/g, "");
  try {
    const list = await api(`/api/places?state=${state}&district=${district}`);
    if ($("district").value !== district) return;
    places = list;
    options("place", "Select city / place", list, (p, i) => i);
    if (list.length) return;
    // No local places: search by district name, only within the chosen state
    const found = await api("/api/search?q=" + encodeURIComponent(districtName));
    if ($("district").value !== district) return;
    const match = found.find(f => plain(f.state) === plain(stateName));
    if (match) show({...match, name: districtName, state: stateName});
    else status("Could not locate this district. Please use the search box.");
  } catch (e) { status("⚠️ " + e.message); }
};
$("place").onchange = () => {
  const p = places[$("place").value];
  if ($("place").value !== "" && p) show({...p, state: $("state").selectedOptions[0].text});
};

/* Buttons */
$("locate").onclick = () => {
  if (!navigator.geolocation) return status("Your browser does not support location.");
  status("Finding your location…");
  navigator.geolocation.getCurrentPosition(
    p => show({name: "My location", latitude: p.coords.latitude, longitude: p.coords.longitude}),
    () => status("⚠️ Location permission was not granted."), {timeout: 10000});
};
$("unit").onclick = () => {
  unit = unit === "C" ? "F" : "C"; store.set("unit", unit);
  $("unit").textContent = "°" + unit;
  if (data) render();
};
$("theme").onclick = () => {
  const light = document.body.classList.toggle("light");
  store.set("light", light);
  if (data) render();
  else { document.body.style.setProperty("--sky1", light ? "#dbeafe" : "#1d4ed8");
         document.body.style.setProperty("--sky2", light ? "#f5f7fb" : "#0b1026"); }
};
$("fav").onclick = () => {
  favs = favs.some(f => same(f, loc)) ? favs.filter(f => !same(f, loc)) : [...favs, loc].slice(-8);
  store.set("favs", favs); chips(); render();
};

/* Start */
if (store.get("light", false)) { document.body.classList.add("light");
  document.body.style.setProperty("--sky1", "#dbeafe"); document.body.style.setProperty("--sky2", "#f5f7fb"); }
$("unit").textContent = "°" + unit;
chips();
api("/api/states").then(s => options("state", "Select state / UT", s, x => x.code)).catch(e => status("⚠️ " + e.message));
show(store.get("last", {name: "New Delhi", state: "Delhi", latitude: 28.6139, longitude: 77.209}));
setInterval(() => { if (loc && !document.hidden) show(loc); }, 600000);

/* Search button */
$("searchBtn").onclick = () => {
  if (items.length) return pick(items[Math.max(active, 0)]);
  if ($("q").value.trim().length < 2) return status("Enter at least 2 characters.");
  $("q").oninput();
};
