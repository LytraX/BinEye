/* global document, localStorage, matchMedia, window */
/*
 * Light or dark before anything is drawn (docs/en/architecture/LOADING.md, "Light and dark").
 * index.html has this inline in its head: the app's own code would come after the first frame. It
 * reads what `utils/store/appearance.ts` reads, by the same rule.
 */
(function () {
  var KEY = 'joy-mode';
  var choice = null;
  try {
    var file = window.bineye && window.bineye.storage;
    if (file) choice = file[KEY] || (Object.keys(file).length ? 'dark' : null);
    else choice = localStorage.getItem(KEY);
  } catch (e) {
    /* The storage can't be read: as at a first visit */
  }
  var dark =
    choice === 'dark' || (choice !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.setAttribute('data-joy-color-scheme', dark ? 'dark' : 'light');
})();
