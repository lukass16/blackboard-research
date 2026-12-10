const film = document.getElementById("film");
const video = document.getElementById("video");
const play = document.getElementById("play");
const expand = document.getElementById("expand");

// Native controls appear once the film runs; before that the poster and the Watch button stand alone.
function playFilm() {
  video.controls = true;
  video.play().catch(() => {});
}

const isFullscreen = () => Boolean(document.fullscreenElement || document.webkitFullscreenElement);

function exitFullscreen() {
  (document.exitFullscreen || document.webkitExitFullscreen).call(document)?.catch?.(() => {});
}

function toggleFullscreen() {
  if (isFullscreen()) {
    exitFullscreen();
  } else if (video.requestFullscreen) {
    video
      .requestFullscreen()
      .then(() => screen.orientation?.lock?.("landscape")?.catch(() => {}))
      .catch(() => {});
  } else if (video.webkitRequestFullscreen) {
    video.webkitRequestFullscreen();
  } else if (video.webkitEnterFullscreen) {
    // iPhone Safari only has the video's own player, and it needs the metadata first.
    try {
      video.webkitEnterFullscreen();
    } catch {
      video.addEventListener("loadedmetadata", () => video.webkitEnterFullscreen(), { once: true });
    }
  }
}

function watchFullscreen() {
  playFilm();
  toggleFullscreen();
}

play.addEventListener("click", playFilm);
expand.addEventListener("click", watchFullscreen);
video.addEventListener("dblclick", toggleFullscreen);
video.addEventListener("play", () => film.classList.add("is-playing"));
video.addEventListener("ended", () => film.classList.remove("is-playing"));

// Buffer ahead as soon as the visitor reaches for the film, not on every page view.
film.addEventListener("pointerenter", () => (video.preload = "auto"), { once: true });

// F fills the screen, Esc leaves it (browsers that keep Esc to themselves do the same), Space or K plays and pauses.
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && isFullscreen()) return exitFullscreen();
  if (event.metaKey || event.ctrlKey || event.altKey || event.target.closest?.("a, button, input, textarea"))
    return;
  const key = event.key.toLowerCase();
  if (key === "f") {
    event.preventDefault();
    watchFullscreen();
  } else if ((key === " " || key === "k") && event.target !== video) {
    event.preventDefault();
    if (video.paused) playFilm();
    else video.pause();
  }
});

video.addEventListener("error", () => film.classList.add("is-empty"));
if (video.error) film.classList.add("is-empty");
