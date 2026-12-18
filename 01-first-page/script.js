const names = ["Никитосина", "друг", "разработчик", "будущий фронтендер"];

const nameEl = document.getElementById("name");
const countEl = document.getElementById("count");
const button = document.getElementById("greetBtn");

let clicks = 0;

button.addEventListener("click", () => {
  clicks += 1;
  countEl.textContent = clicks;

  const nextName = names[clicks % names.length];
  nameEl.textContent = nextName;
});
