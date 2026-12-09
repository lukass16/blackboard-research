const root = document.documentElement;
const button = document.getElementById("theme");
const video = document.getElementById("demo");
const stage = document.getElementById("stage");

const apply = (dark) => {
  root.dataset.theme = dark ? "dark" : "light";
  button.textContent = dark ? "Light" : "Dark";
};

apply(localStorage.getItem("blackboard.theme") === "dark");

button.addEventListener("click", () => {
  const dark = root.dataset.theme !== "dark";
  localStorage.setItem("blackboard.theme", dark ? "dark" : "light");
  apply(dark);
});

// A missing demo file leaves the frame and its caption. A real file fills the frame.
video.addEventListener("error", () => stage.classList.add("is-empty"));
if (video.error) stage.classList.add("is-empty");
