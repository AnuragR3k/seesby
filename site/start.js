// Hides the first screen until site.js is ready to draw it. If that never happens, the page shows anyway.
document.documentElement.classList.add('wait');
setTimeout(() => document.documentElement.classList.remove('wait'), 2000);
// Drawn panels only take up room when there is a script to draw them.
document.documentElement.classList.add('js');
