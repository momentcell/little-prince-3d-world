import { TRAVELER_LETTER } from './letter-data.js?v=9';

const OPEN_MS = 1750;
const CLOSE_MS = 600;
const REDUCED_MS = 250;

export function createLetterOverlay(player, audio, paperCanvas) {
  const select = id => document.getElementById(id);
  const dialog = select('letter-dialog');
  const reader = select('letter-reader');
  const scroll = select('letter-scroll');
  const progress = select('letter-progress');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let timer;
  let closeAfterOpening = false;
  let restoreFocus;

  dialog.style.setProperty('--letter-open-ms', `${OPEN_MS}ms`);
  dialog.style.setProperty('--letter-close-ms', `${CLOSE_MS}ms`);
  dialog.style.setProperty('--letter-reduced-ms', `${REDUCED_MS}ms`);
  dialog.style.setProperty('--letter-fibers', `url("${paperCanvas.toDataURL()}")`);
  select('letter-kicker').textContent = TRAVELER_LETTER.kicker;
  select('letter-title').textContent = TRAVELER_LETTER.title;
  select('letter-wax').textContent = TRAVELER_LETTER.seal;
  select('letter-stamp').textContent = TRAVELER_LETTER.seal;
  select('letter-signoff').textContent = TRAVELER_LETTER.signoff;
  select('letter-paragraphs').replaceChildren(...TRAVELER_LETTER.paragraphs.map(text => {
    const paragraph = document.createElement('p');
    paragraph.textContent = text;
    return paragraph;
  }));

  function updateProgress() {
    const extent = Math.max(1, scroll.scrollHeight - scroll.clientHeight);
    progress.value = Math.round(Math.max(0, Math.min(100, scroll.scrollTop / extent * 100)));
    progress.setAttribute('aria-valuenow', String(progress.value));
  }

  function close() {
    if (dialog.dataset.state === 'opening') {
      closeAfterOpening = true;
      return;
    }
    if (dialog.dataset.state !== 'open') return;
    dialog.dataset.state = 'closing';
    reader.inert = true;
    audio.playPaperFold();
    timer = setTimeout(() => dialog.close(), reducedMotion.matches ? REDUCED_MS : CLOSE_MS);
  }

  function open(onReturn, { cinematic = false } = {}) {
    if (dialog.dataset.state !== 'closed') return;
    restoreFocus = onReturn;
    closeAfterOpening = false;
    player.clearInput();
    player.releaseLock();
    dialog.toggleAttribute('data-cinematic', cinematic);
    dialog.dataset.state = 'opening';
    dialog.showModal();
    scroll.scrollTop = 0;
    updateProgress();
    audio.playPaperUnfold();
    timer = setTimeout(() => {
      dialog.dataset.state = 'open';
      if (closeAfterOpening) {
        close();
      } else if (!cinematic) {
        reader.inert = false;
        scroll.focus({ preventScroll: true });
        updateProgress();
      }
    }, reducedMotion.matches ? REDUCED_MS : OPEN_MS);
  }

  for (const id of ['letter-close', 'letter-return']) select(id).addEventListener('click', close);
  scroll.addEventListener('scroll', updateProgress, { passive: true });
  window.addEventListener('resize', () => { if (dialog.open) updateProgress(); });
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    close();
  });
  function reset() {
    clearTimeout(timer);
    reader.inert = true;
    dialog.dataset.state = 'closed';
    dialog.removeAttribute('data-cinematic');
    restoreFocus?.();
    restoreFocus = undefined;
  }

  dialog.addEventListener('close', () => {
    if (!dialog.open) reset();
  });
  dialog.addEventListener('keydown', event => {
    if (dialog.dataset.state !== 'open' || event.altKey || event.ctrlKey || event.metaKey) return;
    const key = event.code;
    if (!['PageDown', 'PageUp', 'Space'].includes(key)) return;
    if (key === 'Space' && event.target instanceof HTMLButtonElement) return;
    event.preventDefault();
    const backwards = key === 'PageUp' || (key === 'Space' && event.shiftKey);
    scroll.scrollBy({
      top: scroll.clientHeight * (backwards ? -.83 : .83),
      behavior: reducedMotion.matches ? 'auto' : 'smooth',
    });
  });

  return {
    open, close,
    dismiss() {
      if (!dialog.open) return;
      dialog.close();
      reset();
    },
    scrollTo(fraction) {
      if (dialog.dataset.state !== 'open') return;
      scroll.scrollTop = (scroll.scrollHeight - scroll.clientHeight) * fraction;
    },
    get isActive() { return dialog.open; },
  };
}
