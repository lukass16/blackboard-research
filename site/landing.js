const video = document.getElementById("demo");
const stage = document.getElementById("stage");

video.addEventListener("error", () => stage.classList.add("is-empty"));
if (video.error) stage.classList.add("is-empty");
