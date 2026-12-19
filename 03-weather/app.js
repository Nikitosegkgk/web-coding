// ── API ─────────────────────────────────────────────────
// Open-Meteo: бесплатно и без API-ключа.
// 1) geocoding — по названию города находим координаты (и подсказки)
// 2) forecast  — по координатам получаем погоду и прогноз
const GEO_URL = "https://geocoding-api.open-meteo.com/v1/search";
const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";
const UNIT_KEY = "weather-unit";
const PLACE_KEY = "weather-place";       // последний выбранный/найденный город
const GEO_AUTO_KEY = "weather-geo-auto"; // автоопределение уже пробовали

// Запасной город, если местоположение определить не удалось
const DEFAULT_PLACE = {
  name: "Москва",
  admin1: "",
  country: "Россия",
  latitude: 55.75204,
  longitude: 37.61781,
};

// ── Ссылки на элементы ──────────────────────────────────
const searchForm = document.getElementById("searchForm");
const cityInput = document.getElementById("cityInput");
const searchBtn = document.getElementById("searchBtn");
const geoBtn = document.getElementById("geoBtn");
const suggestionsEl = document.getElementById("citySuggestions");
const envNoticeEl = document.getElementById("envNotice");
const statusEl = document.getElementById("statusMessage");
const weatherEl = document.getElementById("weather");

const currentIconEl = document.getElementById("currentIcon");
const cityNameEl = document.getElementById("cityName");
const currentTempEl = document.getElementById("currentTemp");
const currentDescEl = document.getElementById("currentDesc");
const feelsLikeEl = document.getElementById("feelsLike");
const humidityEl = document.getElementById("humidity");
const windEl = document.getElementById("wind");
const forecastEl = document.getElementById("forecast");
const dayDetailsEl = document.getElementById("dayDetails");
const unitCBtn = document.getElementById("unitC");
const unitFBtn = document.getElementById("unitF");
const currentUnitEl = document.getElementById("currentUnit");

// ── Состояние ───────────────────────────────────────────
let isLoading = false;
let weatherRequestId = 0; // защита от гонки запросов: рисуем только последний
let geocodeRequestId = 0;

// Автодополнение
let debounceTimer = null;
let suggestSeq = 0;
let citySuggestions = [];
let activeSuggestion = -1;

// Прогноз и выбранный день
let days = [];
let selectedDayIndex = null;

// Погода в последних единицах и последние данные (чтобы перерисовать без запроса)
let temperatureUnit = loadUnit(); // "C" | "F"
let lastData = null;
let lastPlaceName = "";

// ── События поиска ──────────────────────────────────────

// В превью OpenCode <form> заблокирован песочницей,
// поэтому ловим кнопку и Enter вручную.
searchBtn.addEventListener("click", () => searchCity(cityInput.value));

searchForm.addEventListener("submit", (event) => event.preventDefault());

// Подсказки по мере ввода (с задержкой, чтобы не дёргать API на каждую букву)
cityInput.addEventListener("input", () => {
  activeSuggestion = -1;
  clearTimeout(debounceTimer);

  const query = cityInput.value.trim();
  if (query.length < 2) {
    hideSuggestions();
    return;
  }
  debounceTimer = setTimeout(() => loadSuggestions(query), 250);
});

// Повторный фокус в поле — снова показать подсказки, если уже есть текст
cityInput.addEventListener("focus", () => {
  const query = cityInput.value.trim();
  if (query.length >= 2) loadSuggestions(query);
});

// Клавиатура: стрелки — выбор подсказки, Enter — выбрать/искать, Esc — закрыть
cityInput.addEventListener("keydown", (event) => {
  const dropdownOpen = !suggestionsEl.classList.contains("hidden");
  const hasItems = dropdownOpen && citySuggestions.length > 0;

  if (hasItems && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
    event.preventDefault();
    const step = event.key === "ArrowDown" ? 1 : -1;
    activeSuggestion = (activeSuggestion + step + citySuggestions.length) % citySuggestions.length;
    highlightSuggestions();
    return;
  }

  if (event.key === "Escape") {
    hideSuggestions();
    return;
  }

  if (event.key === "Enter") {
    event.preventDefault();
    if (hasItems && activeSuggestion >= 0) {
      chooseSuggestion(activeSuggestion);
    } else {
      searchCity(cityInput.value);
    }
  }
});

// Клик по подсказке не должен уводить фокус из поля до обработки click
suggestionsEl.addEventListener("mousedown", (event) => event.preventDefault());
cityInput.addEventListener("blur", () => hideSuggestions());

geoBtn.addEventListener("click", searchMyLocation);

// Переключатель единиц температуры (°C / °F)
unitCBtn.addEventListener("click", () => setTemperatureUnit("C"));
unitFBtn.addEventListener("click", () => setTemperatureUnit("F"));

// Клик по карточке дня — открыть/закрыть подробности
forecastEl.addEventListener("click", (event) => {
  const card = event.target.closest(".forecast-day");
  if (!card) return;
  const index = Number(card.dataset.index);
  selectDay(index === selectedDayIndex ? null : index);
});

// Крестик в панели подробностей
dayDetailsEl.addEventListener("click", (event) => {
  if (event.target.closest(".day-details-close")) selectDay(null);
});

// ── Подсказки городов ───────────────────────────────────

// Запрос к геокодеру: берём с запасом и оставляем только населённые пункты
// (feature_code PPL, PPLA, PPLC…), иначе на «Каз» первым придёт Казахстан.
async function fetchPlaces(query, count) {
  const response = await fetch(
    `${GEO_URL}?name=${encodeURIComponent(query)}&count=${count}&language=ru&format=json`
  );
  if (!response.ok) throw new Error("Geocoding HTTP " + response.status);

  const data = await response.json();
  const results = data.results || [];
  const populated = results.filter((place) => !place.feature_code || place.feature_code.startsWith("PPL"));
  return populated.length > 0 ? populated : results;
}

async function loadSuggestions(query) {
  const seq = ++suggestSeq;

  try {
    const places = await fetchPlaces(query, 8);
    if (seq !== suggestSeq) return; // пришёл устаревший ответ — игнорируем

    citySuggestions = places.slice(0, 6);
    activeSuggestion = -1;
    renderSuggestions(query);
  } catch {
    if (seq === suggestSeq) hideSuggestions();
  }
}

function renderSuggestions(query) {
  suggestionsEl.innerHTML = "";

  if (citySuggestions.length === 0) {
    hideSuggestions();
    return;
  }

  const lowerQuery = query.toLowerCase();

  citySuggestions.forEach((place, index) => {
    const li = document.createElement("li");
    li.className = "suggestion";
    li.setAttribute("role", "option");
    li.setAttribute("aria-selected", "false");

    const name = document.createElement("span");
    name.className = "suggestion-name";

    // Подсвечиваем совпавшее начало названия
    if (lowerQuery && place.name.toLowerCase().startsWith(lowerQuery)) {
      const match = document.createElement("strong");
      match.textContent = place.name.slice(0, query.length);
      name.append(match, place.name.slice(query.length));
    } else {
      name.textContent = place.name;
    }

    const region = document.createElement("span");
    region.className = "suggestion-region";
    region.textContent = [place.admin1 && place.admin1 !== place.name ? place.admin1 : null, place.country]
      .filter(Boolean)
      .join(", ");

    li.append(name, region);
    li.addEventListener("click", () => chooseSuggestion(index));
    li.addEventListener("mousemove", () => {
      if (activeSuggestion !== index) {
        activeSuggestion = index;
        highlightSuggestions();
      }
    });
    suggestionsEl.appendChild(li);
  });

  suggestionsEl.classList.remove("hidden");
  cityInput.setAttribute("aria-expanded", "true");
}

function highlightSuggestions() {
  Array.from(suggestionsEl.children).forEach((li, index) => {
    const active = index === activeSuggestion;
    li.classList.toggle("active", active);
    li.setAttribute("aria-selected", active ? "true" : "false");
  });

  const activeEl = suggestionsEl.children[activeSuggestion];
  if (activeEl) activeEl.scrollIntoView({ block: "nearest" });
}

function hideSuggestions() {
  suggestionsEl.classList.add("hidden");
  suggestionsEl.innerHTML = "";
  cityInput.setAttribute("aria-expanded", "false");
  activeSuggestion = -1;
}

function chooseSuggestion(index) {
  const place = citySuggestions[index];
  if (!place) return;

  geocodeRequestId++; // отменяем возможный незавершённый поиск по тексту
  cityInput.value = place.name;
  hideSuggestions();
  showForecastForPlace(place);
}

// ── Поиск по названию города ────────────────────────────

async function searchCity(cityName) {
  const city = cityName.trim();

  if (city === "") {
    showStatus("Введите название города — например, Казань.", "error");
    cityInput.focus();
    return;
  }

  const requestId = ++geocodeRequestId;
  hideSuggestions();
  setBusy(true);
  showStatus("Ищем город…", "loading");

  try {
    // Шаг 1: город → координаты
    const places = await fetchPlaces(city, 8);
    if (requestId !== geocodeRequestId) return; // уже ищем другой город

    const place = places[0];
    if (!place) {
      setBusy(false);
      showStatus(`Город «${city}» не найден. Проверь название или напиши по-английски.`, "error");
      return;
    }

    // Шаг 2: координаты → погода
    await showForecastForPlace(place);
  } catch (error) {
    console.error(error);
    if (requestId === geocodeRequestId) {
      setBusy(false);
      showStatus("Не удалось загрузить погоду. Проверь подключение к интернету и попробуй ещё раз.", "error");
    }
  }
}

async function showForecastForPlace(place) {
  const requestId = ++weatherRequestId;
  setBusy(true);
  showStatus("Загружаем прогноз…", "loading");

  try {
    const data = await fetchForecastData(place.latitude, place.longitude);
    if (requestId !== weatherRequestId) return;

    renderWeather(data, formatPlaceName(place));
    savePlace(place); // запоминаем город, чтобы открыть его при следующем визите
    hideStatus();
  } catch (error) {
    console.error(error);
    if (requestId === weatherRequestId) {
      showStatus("Не удалось загрузить погоду. Проверь подключение к интернету и попробуй ещё раз.", "error");
    }
  } finally {
    if (requestId === weatherRequestId) setBusy(false);
  }
}

function formatPlaceName(place) {
  const parts = [place.name];
  if (place.admin1 && place.admin1 !== place.name) parts.push(place.admin1);
  if (place.country) parts.push(place.country);
  return parts.join(", ");
}

// ── Погода по координатам ───────────────────────────────

async function fetchForecastData(latitude, longitude) {
  const params = new URLSearchParams({
    latitude,
    longitude,
    current: "temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m",
    daily: [
      "weather_code",
      "temperature_2m_max",
      "temperature_2m_min",
      "apparent_temperature_max",
      "apparent_temperature_min",
      "wind_speed_10m_max",
      "wind_gusts_10m_max",
      "precipitation_sum",
      "precipitation_probability_max",
      "sunrise",
      "sunset",
    ].join(","),
    hourly: "temperature_2m,relative_humidity_2m,precipitation_probability,precipitation,weather_code",
    wind_speed_unit: "ms",
    timezone: "auto",
    forecast_days: "5",
  });

  const response = await fetch(`${FORECAST_URL}?${params}`);
  if (!response.ok) throw new Error("Forecast HTTP " + response.status);
  return response.json();
}

// ── Погода по геолокации ────────────────────────────────

function searchMyLocation() {
  if (!navigator.geolocation) {
    showStatus("Браузер не умеет определять местоположение — введи город вручную.", "error");
    return;
  }

  showStatus("Определяем местоположение…", "loading");

  navigator.geolocation.getCurrentPosition(
    async (position) => {
      geocodeRequestId++; // отменяем незавершённый поиск по тексту
      const { latitude, longitude } = position.coords;

      showStatus("Определяем город…", "loading");
      const place = await reverseGeocode(latitude, longitude);

      if (place.name !== "Моё местоположение") cityInput.value = place.name;
      await showForecastForPlace({ ...place, latitude, longitude });
    },
    (error) => {
      console.warn("Geolocation:", error.message);
      if (error.code === 1) {
        showStatus(
          "Доступ к геолокации запрещён. Разреши определение местоположения для этого сайта в настройках браузера или введи город вручную.",
          "error"
        );
      } else if (error.code === 2) {
        showStatus(
          "Браузер не смог определить местоположение (возможно, выключены службы геолокации). Введи город вручную.",
          "error"
        );
      } else {
        showStatus("Не удалось определить местоположение вовремя — введи город вручную.", "error");
      }
    },
    { timeout: 10000, maximumAge: 600000 }
  );
}

// ── Автоопределение города при открытии ─────────────────

function getCurrentPosition(options) {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, options);
  });
}

async function tryAutoLocate() {
  showStatus("Определяем ваш город…", "loading");

  try {
    const position = await getCurrentPosition({ timeout: 10000, maximumAge: 600000 });
    const { latitude, longitude } = position.coords;

    showStatus("Определяем город…", "loading");
    const place = await reverseGeocode(latitude, longitude);

    if (place.name !== "Моё местоположение") cityInput.value = place.name;
    await showForecastForPlace({ ...place, latitude, longitude });
    return true;
  } catch (error) {
    console.warn("Автоопределение местоположения не удалось:", error && error.message ? error.message : error);
    return false;
  }
}

function savePlace(place) {
  try {
    localStorage.setItem(
      PLACE_KEY,
      JSON.stringify({
        name: place.name,
        admin1: place.admin1 || "",
        country: place.country || "",
        latitude: place.latitude,
        longitude: place.longitude,
      })
    );
  } catch {
    /* хранилище недоступно (песочница превью) */
  }
}

function loadPlace() {
  try {
    const raw = localStorage.getItem(PLACE_KEY);
    if (!raw) return null;
    const place = JSON.parse(raw);
    if (!place || !place.name || typeof place.latitude !== "number" || typeof place.longitude !== "number") {
      return null;
    }
    return place;
  } catch {
    return null;
  }
}

function geoAutoTried() {
  try {
    return localStorage.getItem(GEO_AUTO_KEY) === "1";
  } catch {
    return false;
  }
}

function markGeoAutoTried() {
  try {
    localStorage.setItem(GEO_AUTO_KEY, "1");
  } catch {
    /* ignore */
  }
}

function showPreviewNotice() {
  envNoticeEl.innerHTML =
    "Это локальная копия во встроенном превью: песочница блокирует запросы к погодным сервисам, " +
    "поэтому поиск и геолокация здесь не работают. Открой опубликованную версию: " +
    '<a href="https://nikitosegkgk.github.io/web-coding/03-weather/" target="_blank" rel="noopener">' +
    "nikitosegkgk.github.io/web-coding/03-weather/</a>";
  envNoticeEl.classList.remove("hidden");
}

async function initWeather() {
  // В песочнице превью внешние запросы запрещены — объясняем, что делать
  if (location.protocol === "oc-preview:") {
    showPreviewNotice();
    return;
  }

  // 1. В прошлый раз город уже выбрали — показываем его сразу
  const saved = loadPlace();
  if (saved) {
    if (saved.name !== "Моё местоположение") cityInput.value = saved.name;
    await showForecastForPlace(saved);
    return;
  }

  // 2. Первый визит: один раз пробуем определить город автоматически
  if (navigator.geolocation && !geoAutoTried()) {
    markGeoAutoTried();
    const located = await tryAutoLocate();
    if (located) return;
  }

  // 3. Не получилось — показываем Москву
  await showForecastForPlace(DEFAULT_PLACE);
}

// Координаты → название города.
// Open-Meteo reverse-геокодинг не умеет, поэтому BigDataCloud
// (бесплатный клиентский endpoint, без API-ключа).
async function reverseGeocode(latitude, longitude) {
  try {
    const params = new URLSearchParams({
      latitude,
      longitude,
      localityLanguage: "ru",
    });

    const response = await fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?${params}`);
    if (!response.ok) throw new Error("Reverse geocode HTTP " + response.status);

    const data = await response.json();

    // "город Екатеринбург" → "Екатеринбург"
    const rawName = data.city || data.locality || data.principalSubdivision || "";
    const name = rawName.replace(/^город\s+/i, "").trim();

    return {
      name: name || "Моё местоположение",
      admin1: data.principalSubdivision && data.principalSubdivision !== name ? data.principalSubdivision : "",
      country: data.countryName || "",
    };
  } catch (error) {
    console.warn("Reverse geocode:", error);
    // Не смогли узнать название — погоду всё равно покажем
    return { name: "Моё местоположение", admin1: "", country: "" };
  }
}

// ── Отрисовка текущей погоды и прогноза ─────────────────

function renderWeather(data, placeName) {
  const current = data.current;
  const now = describeWeather(current.weather_code);

  lastData = data;
  lastPlaceName = placeName;

  cityNameEl.textContent = placeName;
  currentIconEl.textContent = now.icon;
  currentTempEl.textContent = formatTemp(current.temperature_2m);
  currentUnitEl.textContent = temperatureUnit;
  currentDescEl.textContent = now.label;
  feelsLikeEl.textContent = formatTemp(current.apparent_temperature);
  humidityEl.textContent = Math.round(current.relative_humidity_2m) + "%";
  windEl.textContent = formatDecimal(current.wind_speed_10m) + " м/с";

  days = buildDays(data);

  // Сбрасываем выбранный день при новом городе
  selectedDayIndex = null;
  dayDetailsEl.classList.add("hidden");
  dayDetailsEl.innerHTML = "";

  forecastEl.innerHTML = "";

  days.forEach((day, index) => {
    const info = describeWeather(day.code);

    const card = document.createElement("button");
    card.type = "button";
    card.className = "forecast-day" + (index === 0 ? " today" : "");
    card.dataset.index = index;
    card.title = info.label + " · " + formatFullDate(day.dateStr);
    card.setAttribute("aria-pressed", "false");
    card.setAttribute(
      "aria-label",
      `${weekdayShort(day.dateStr)}: ${info.label}, от ${formatTemp(day.min)} до ${formatTemp(day.max)}`
    );

    const name = document.createElement("span");
    name.className = "fday-name";
    name.textContent = weekdayShort(day.dateStr);

    const icon = document.createElement("span");
    icon.className = "fday-icon";
    icon.textContent = info.icon;
    icon.setAttribute("aria-hidden", "true");

    const temps = document.createElement("div");
    temps.className = "fday-temps";

    const maxEl = document.createElement("span");
    maxEl.className = "fday-max";
    maxEl.textContent = formatTemp(day.max);

    const minEl = document.createElement("span");
    minEl.className = "fday-min";
    minEl.textContent = formatTemp(day.min);

    temps.append(maxEl, minEl);
    card.append(name, icon, temps);
    forecastEl.appendChild(card);
  });

  weatherEl.classList.remove("hidden");
}

// Собираем данные по дням в удобные объекты + средняя влажность за день
function buildDays(data) {
  const humidityByDate = averageHumidityByDate(data.hourly);
  const hourlyByDate = groupHourlyByDate(data.hourly);
  const daily = data.daily;

  return daily.time.map((dateStr, i) => ({
    dateStr,
    code: daily.weather_code[i],
    max: daily.temperature_2m_max[i],
    min: daily.temperature_2m_min[i],
    feelsMax: daily.apparent_temperature_max ? daily.apparent_temperature_max[i] : null,
    feelsMin: daily.apparent_temperature_min ? daily.apparent_temperature_min[i] : null,
    windMax: daily.wind_speed_10m_max ? daily.wind_speed_10m_max[i] : null,
    gusts: daily.wind_gusts_10m_max ? daily.wind_gusts_10m_max[i] : null,
    precip: daily.precipitation_sum ? daily.precipitation_sum[i] : null,
    precipProb: daily.precipitation_probability_max ? daily.precipitation_probability_max[i] : null,
    sunrise: daily.sunrise ? daily.sunrise[i] : null,
    sunset: daily.sunset ? daily.sunset[i] : null,
    humidityAvg: humidityByDate.has(dateStr) ? humidityByDate.get(dateStr) : null,
    hourly: hourlyByDate.has(dateStr) ? hourlyByDate.get(dateStr) : [],
  }));
}

// Почасовые данные, сгруппированные по датам:
// Map("2026-12-18" → [{hour, temp, precipProb, precip, code}, ...])
function groupHourlyByDate(hourly) {
  const result = new Map();
  if (!hourly || !hourly.time || !hourly.temperature_2m) return result;

  const probs = hourly.precipitation_probability || [];
  const amounts = hourly.precipitation || [];
  const codes = hourly.weather_code || [];

  hourly.time.forEach((timestamp, i) => {
    const temp = hourly.temperature_2m[i];
    if (temp == null) return;

    const date = timestamp.slice(0, 10); // "2026-12-18T14:00" → "2026-12-18"
    const hour = Number(timestamp.slice(11, 13));

    if (!result.has(date)) result.set(date, []);
    result.get(date).push({
      hour,
      temp,
      precipProb: probs[i] != null ? probs[i] : 0,
      precip: amounts[i] != null ? amounts[i] : 0,
      code: codes[i] != null ? codes[i] : null,
    });
  });

  result.forEach((list) => list.sort((a, b) => a.hour - b.hour));
  return result;
}

function averageHumidityByDate(hourly) {
  const result = new Map();
  if (!hourly || !hourly.time || !hourly.relative_humidity_2m) return result;

  const sums = new Map();
  hourly.time.forEach((timestamp, i) => {
    const value = hourly.relative_humidity_2m[i];
    if (value == null) return;
    const date = timestamp.slice(0, 10); // "2026-12-18T14:00" → "2026-12-18"
    const acc = sums.get(date) || { sum: 0, count: 0 };
    acc.sum += value;
    acc.count += 1;
    sums.set(date, acc);
  });

  sums.forEach((acc, date) => result.set(date, acc.sum / acc.count));
  return result;
}

// ── Подробности выбранного дня ──────────────────────────

function selectDay(index) {
  selectedDayIndex = index;

  Array.from(forecastEl.children).forEach((card, i) => {
    const selected = i === index;
    card.classList.toggle("selected", selected);
    card.setAttribute("aria-pressed", selected ? "true" : "false");
  });

  if (index === null || !days[index]) {
    dayDetailsEl.classList.add("hidden");
    dayDetailsEl.innerHTML = "";
    return;
  }

  renderDayDetails(days[index]);
}

function renderDayDetails(day) {
  const info = describeWeather(day.code);

  const details = [
    { label: "Ощущается днём", value: formatTemp(day.feelsMax), note: "" },
    { label: "Ощущается ночью", value: formatTemp(day.feelsMin), note: "" },
    {
      label: "Влажность",
      value: day.humidityAvg != null ? Math.round(day.humidityAvg) + "%" : "—",
      note: "средняя за день",
    },
    {
      label: "Ветер",
      value: day.windMax != null ? formatDecimal(day.windMax) + " м/с" : "—",
      note: day.gusts != null ? "порывы до " + formatDecimal(day.gusts) + " м/с" : "",
    },
    {
      label: "Осадки",
      value: day.precip != null ? formatDecimal(day.precip) + " мм" : "—",
      note: day.precipProb != null ? "вероятность " + Math.round(day.precipProb) + "%" : "",
    },
    {
      label: "Солнце",
      value: day.sunrise ? "↑ " + timeOf(day.sunrise) : "—",
      note: day.sunset ? "↓ " + timeOf(day.sunset) : "",
    },
  ];

  dayDetailsEl.innerHTML = "";

  const head = document.createElement("div");
  head.className = "day-details-head";

  const heading = document.createElement("div");
  const title = document.createElement("div");
  title.className = "day-details-title";
  title.textContent = formatFullDate(day.dateStr);

  const sub = document.createElement("div");
  sub.className = "day-details-sub";
  sub.textContent = `${info.icon} ${info.label} · днём ${formatTemp(day.max)}, ночью ${formatTemp(day.min)}`;
  heading.append(title, sub);

  const close = document.createElement("button");
  close.type = "button";
  close.className = "day-details-close";
  close.textContent = "×";
  close.title = "Закрыть";
  close.setAttribute("aria-label", "Закрыть подробности");
  head.append(heading, close);

  const grid = document.createElement("div");
  grid.className = "day-details-grid";

  details.forEach((item) => {
    const cell = document.createElement("div");
    cell.className = "day-detail";

    const label = document.createElement("span");
    label.className = "day-detail-label";
    label.textContent = item.label;

    const value = document.createElement("span");
    value.className = "day-detail-value";
    value.textContent = item.value;

    cell.append(label, value);

    if (item.note) {
      const note = document.createElement("span");
      note.className = "day-detail-note";
      note.textContent = item.note;
      cell.appendChild(note);
    }

    grid.appendChild(cell);
  });

  dayDetailsEl.append(head, grid, renderHourlyChart(day));
  dayDetailsEl.classList.remove("hidden");
}

// ── Почасовой график температуры (SVG без библиотек) ────

function renderHourlyChart(day) {
  const section = document.createElement("div");
  section.className = "hourly";

  const head = document.createElement("div");
  head.className = "hourly-head";

  const title = document.createElement("span");
  title.className = "hourly-title";
  title.textContent = "Температура по часам";

  const unitLabel = document.createElement("span");
  unitLabel.className = "hourly-unit";
  unitLabel.textContent = `°${temperatureUnit} · осадки, %`;
  head.append(title, unitLabel);

  const scroll = document.createElement("div");
  scroll.className = "hourly-scroll";
  scroll.innerHTML = buildHourlyChartMarkup(day);

  section.append(head, scroll);
  return section;
}

function buildHourlyChartMarkup(day) {
  const hourly = day.hourly || [];
  if (hourly.length === 0) {
    return '<p class="hourly-empty">Нет почасовых данных</p>';
  }

  // Геометрия графика в координатах viewBox
  const W = 460;
  const H = 206;
  const left = 22;
  const right = 16;
  const top = 26;
  const bottom = 70; // место под подписи часов, иконки погоды и осадки
  const plotW = W - left - right;
  const plotH = H - top - bottom;
  const baseY = top + plotH;

  // °C → текущие единицы (°C или °F)
  const values = hourly.map((point) => convertTemp(point.temp));

  let min = Math.min(...values);
  let max = Math.max(...values);
  if (min === max) {
    min -= 2;
    max += 2;
  }
  const pad = (max - min) * 0.18;
  const yMin = min - pad;
  const yMax = max + pad;

  const xOf = (i) => left + (hourly.length === 1 ? plotW / 2 : (i * plotW) / (hourly.length - 1));
  const yOf = (v) => top + ((yMax - v) / (yMax - yMin)) * plotH;

  const points = hourly.map((point, i) => [xOf(i), yOf(values[i])]);
  const linePath = points
    .map(([x, y], i) => (i === 0 ? "M" : "L") + x.toFixed(1) + " " + y.toFixed(1))
    .join(" ");
  const firstX = points[0][0].toFixed(1);
  const lastX = points[points.length - 1][0].toFixed(1);
  const areaPath =
    `M${firstX} ${baseY} L` +
    points.map(([x, y]) => x.toFixed(1) + " " + y.toFixed(1)).join(" L") +
    ` L${lastX} ${baseY} Z`;

  // Если выбран сегодняшний день — отметим текущий час пунктиром
  let nowHour = null;
  const now = new Date();
  const todayStr =
    now.getFullYear() +
    "-" +
    String(now.getMonth() + 1).padStart(2, "0") +
    "-" +
    String(now.getDate()).padStart(2, "0");
  if (day.dateStr === todayStr) nowHour = now.getHours();

  let nowIndex = -1;
  if (nowHour !== null) nowIndex = hourly.findIndex((point) => point.hour === nowHour);

  const parts = [];

  // Горизонтальная сетка
  [0, 0.5, 1].forEach((k) => {
    const y = (top + plotH * k).toFixed(1);
    parts.push(`<line class="chart-grid" x1="${left}" y1="${y}" x2="${W - right}" y2="${y}"/>`);
  });

  // Столбики вероятности осадков (растут вверх от baseY)
  const MAX_BAR = 32;
  hourly.forEach((point, i) => {
    const prob = Math.max(0, Math.min(100, point.precipProb || 0));
    const barH = (prob / 100) * MAX_BAR;
    if (barH < 1) return;
    const x = points[i][0];
    parts.push(
      `<rect class="chart-precip-bar" x="${(x - 2.5).toFixed(1)}" y="${(baseY - barH).toFixed(1)}" width="5" height="${barH.toFixed(1)}" rx="2.2"/>`
    );
  });

  // Вертикальная пунктирная линия «сейчас»
  if (nowIndex !== -1) {
    const nx = points[nowIndex][0].toFixed(1);
    parts.push(`<line class="chart-now" x1="${nx}" y1="${top - 6}" x2="${nx}" y2="${baseY}"/>`);
  }

  parts.push(`<path class="chart-area" d="${areaPath}"/>`);
  parts.push(`<path class="chart-line" d="${linePath}"/>`);

  // Точки; каждые 3 часа — температура, время, иконка погоды и вероятность осадков
  hourly.forEach((point, i) => {
    const [x, y] = points[i];
    const isNow = i === nowIndex;
    parts.push(
      `<circle class="chart-dot${isNow ? " now" : ""}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${isNow ? 4.5 : 2.8}"/>`
    );

    if (point.hour % 3 === 0) {
      parts.push(
        `<text class="chart-temp-label" x="${x.toFixed(1)}" y="${(y - 10).toFixed(1)}">${formatChartTemp(values[i])}</text>`
      );
      parts.push(
        `<text class="chart-hour-label" x="${x.toFixed(1)}" y="${baseY + 15}">${String(point.hour).padStart(2, "0")}:00</text>`
      );

      if (point.code != null) {
        const icon = describeWeather(point.code).icon;
        parts.push(
          `<text class="chart-icon" x="${x.toFixed(1)}" y="${baseY + 38}" text-anchor="middle" dominant-baseline="central">${icon}</text>`
        );
      }

      const prob = Math.round(point.precipProb || 0);
      parts.push(
        `<text class="chart-precip-label${prob > 0 ? " has-precip" : ""}" x="${x.toFixed(1)}" y="${baseY + 58}">${prob}%</text>`
      );
    }
  });

  const ariaLabel = `График температуры и осадков по часам: ${formatFullDate(day.dateStr)}`;

  return (
    `<svg class="hourly-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${ariaLabel}">` +
    `<defs><linearGradient id="chartFill" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0%" stop-color="#38bdf8" stop-opacity="0.35"/>` +
    `<stop offset="100%" stop-color="#38bdf8" stop-opacity="0"/>` +
    `</linearGradient></defs>` +
    parts.join("") +
    `</svg>`
  );
}

// ── Единицы температуры (°C / °F) ───────────────────────

function setTemperatureUnit(unit) {
  if (unit === temperatureUnit) return;

  temperatureUnit = unit;
  saveUnit();
  updateUnitButtons();
  redrawForUnit();
}

function updateUnitButtons() {
  const isC = temperatureUnit === "C";
  unitCBtn.classList.toggle("active", isC);
  unitCBtn.setAttribute("aria-pressed", String(isC));
  unitFBtn.classList.toggle("active", !isC);
  unitFBtn.setAttribute("aria-pressed", String(!isC));
  currentUnitEl.textContent = temperatureUnit;
}

// Перерисовать последние данные в новых единицах, не запрашивая API заново
function redrawForUnit() {
  if (!lastData) return;

  const keepDay = selectedDayIndex;
  renderWeather(lastData, lastPlaceName);
  if (keepDay !== null) selectDay(keepDay); // панель дня остаётся открытой
}

function saveUnit() {
  try {
    localStorage.setItem(UNIT_KEY, temperatureUnit);
  } catch {
    /* в песочнице превью хранилище недоступно */
  }
}

function loadUnit() {
  try {
    return localStorage.getItem(UNIT_KEY) === "F" ? "F" : "C";
  } catch {
    return "C";
  }
}

// ── Форматирование ──────────────────────────────────────

// Одна десятая, русская запятая: 1.25 → "1,3", 2.0 → "2"
function formatDecimal(value) {
  const rounded = Math.round(value * 10) / 10;
  if (Number.isInteger(rounded)) return String(rounded);
  return rounded.toFixed(1).replace(".", ",");
}

// Перевод из °C (как отдаёт API) в выбранные единицы
function convertTemp(celsius) {
  return temperatureUnit === "F" ? (celsius * 9) / 5 + 32 : celsius;
}

// Форматирование уже переведённой температуры: +0,4°, 0°, −0,8°.
function formatDisplayTemp(value) {
  const rounded = Math.round(Number(value) * 10) / 10;
  if (rounded === 0) return "0°";

  const sign = rounded > 0 ? "+" : "−"; // настоящий минус, не дефис
  return sign + formatDecimal(Math.abs(rounded)) + "°";
}

// Температура из °C в текущих единицах: +0,4°, 0°, −0,8°. Без «+0°» и «-0°».
function formatTemp(celsius) {
  if (celsius == null || Number.isNaN(Number(celsius))) return "—";
  return formatDisplayTemp(convertTemp(Number(celsius)));
}

// Короткая подпись для графика: целые градусы со знаком
function formatChartTemp(displayValue) {
  const rounded = Math.round(displayValue);
  if (rounded === 0) return "0°";
  const sign = rounded > 0 ? "+" : "−";
  return sign + Math.abs(rounded) + "°";
}

function timeOf(isoDateTime) {
  return isoDateTime.slice(11, 16); // "2026-12-18T08:55" → "08:55"
}

function weekdayShort(dateStr) {
  // "2026-12-18" → Date в локальном времени, чтобы день недели не съехал
  const [year, month, day] = dateStr.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString("ru-RU", { weekday: "short" });
}

function formatFullDate(dateStr) {
  const [year, month, day] = dateStr.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  const weekday = date.toLocaleDateString("ru-RU", { weekday: "long" });
  const dayMonth = date.toLocaleDateString("ru-RU", { day: "numeric", month: "long" });
  return weekday.charAt(0).toUpperCase() + weekday.slice(1) + ", " + dayMonth;
}

// ── Состояния интерфейса ────────────────────────────────

function showStatus(text, kind) {
  statusEl.textContent = text;
  statusEl.className = "status " + kind;
}

function hideStatus() {
  statusEl.textContent = "";
  statusEl.className = "status hidden";
}

function setBusy(busy) {
  isLoading = busy;
  searchBtn.disabled = busy;
  geoBtn.disabled = busy;
  searchBtn.textContent = busy ? "Загрузка…" : "Найти";
}

// ── Коды погоды WMO → картинка и описание ───────────────
// Документация: https://open-meteo.com/en/docs (Weather variable documentation)

const WEATHER_CODES = {
  0: ["☀️", "Ясно"],
  1: ["🌤️", "Преимущественно ясно"],
  2: ["⛅", "Переменная облачность"],
  3: ["☁️", "Пасмурно"],
  45: ["🌫️", "Туман"],
  48: ["🌫️", "Туман с изморозью"],
  51: ["🌦️", "Слабая морось"],
  53: ["🌦️", "Морось"],
  55: ["🌧️", "Сильная морось"],
  56: ["🌧️", "Ледяная морось"],
  57: ["🌧️", "Сильная ледяная морось"],
  61: ["🌦️", "Небольшой дождь"],
  63: ["🌧️", "Дождь"],
  65: ["🌧️", "Сильный дождь"],
  66: ["🌧️", "Ледяной дождь"],
  67: ["🌧️", "Сильный ледяной дождь"],
  71: ["❄️", "Небольшой снег"],
  73: ["❄️", "Снег"],
  75: ["❄️", "Сильный снег"],
  77: ["❄️", "Снежная крупа"],
  80: ["🌦️", "Небольшой ливень"],
  81: ["🌧️", "Ливень"],
  82: ["🌧️", "Сильный ливень"],
  85: ["🌨️", "Небольшой снегопад"],
  86: ["🌨️", "Сильный снегопад"],
  95: ["⛈️", "Гроза"],
  96: ["⛈️", "Гроза с градом"],
  99: ["⛈️", "Сильная гроза с градом"],
};

function describeWeather(code) {
  const found = WEATHER_CODES[code];
  if (!found) return { icon: "🌡️", label: "Погода (код " + code + ")" };
  return { icon: found[0], label: found[1] };
}

// ── Старт ───────────────────────────────────────────────
// Вызываем в самом конце: к этому моменту объявлены все переменные
// и функции (иначе isLoading попадёт в «мёртвую зону» let).
updateUnitButtons(); // показать сохранённые единицы (°C или °F)
initWeather(); // автоопределение города → прошлый город → Москва
