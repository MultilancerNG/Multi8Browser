const previews = {
  library: {
    title: "Your browser profiles, in one place.",
    copy: "Find a profile by name or group, then launch its isolated browser on your host.",
    image: "assets/desktop-dark.webp",
    light: "assets/desktop-light.webp",
    alt: "Multi8Browser profile library, with Launch actions beside individual profiles.",
    width: 1440,
    height: 960,
  },
  sharing: {
    title: "Choose who can use each profile.",
    copy: "Grant a teammate view-only, interactive, or management access. Revoke their grant to end an active connection.",
    image: "assets/share.webp",
    alt: "The Share profile dialog showing a team member selection and per-profile permission controls.",
    width: 1280,
    height: 850,
  },
  audit: {
    title: "See who changed access.",
    copy: "Review invitations, permission changes, and session events by member and time.",
    image: "assets/audit.webp",
    alt: "Workspace audit log listing profile-sharing actions, actors, and timestamps.",
    width: 1280,
    height: 850,
  },
  mobile: {
    title: "Take the workspace with you.",
    copy: "Use your phone to find a shared profile, open its remote browser, and manage a session.",
    image: "assets/mobile-dark.webp",
    light: "assets/mobile-light.webp",
    alt: "The mobile profile library with a touch-friendly layout and per-profile Launch buttons.",
    width: 412,
    height: 839,
  },
};
const buttons = document.querySelectorAll("[data-preview]");
const figure = document.querySelector("#tour-preview");
const image = document.querySelector("#preview-image");
const zoom = document.querySelector("#preview-zoom");

const themeToggle = document.querySelector("#light-preview");
const checkbox = themeToggle.querySelector("input");
let active = buttons[0];

function activate(button) {
  active = button;
  const selected = button.dataset.preview;
  const preview = previews[selected];
  for (const control of buttons)
    control.setAttribute("aria-pressed", String(control === button));
  document.querySelector("#preview-title").textContent = preview.title;
  document.querySelector("#preview-copy").textContent = preview.copy;
  image.width = preview.width;
  image.height = preview.height;
  image.alt = preview.alt;
  themeToggle.hidden = !preview.light;
  const source =
    preview.light && checkbox.checked ? preview.light : preview.image;
  image.src = source;
  zoom.href = source;
  zoom.setAttribute(
    "aria-label",
    "Open full-size " + button.textContent.trim().toLowerCase() + " screenshot",
  );
  figure.classList.toggle("mobile-preview", selected === "mobile");
}

for (const button of buttons)
  button.addEventListener("click", () => activate(button));
document.querySelector(".tour-menu").classList.add("enabled");

checkbox.addEventListener("change", () => activate(active));
themeToggle.hidden = false;
