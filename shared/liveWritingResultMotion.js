export function mountResultMotion(container, source, format, position = 'center') {
  const video = container.ownerDocument.createElement('video');
  if (!video.canPlayType(`video/${format}`)) return;
  video.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0;pointer-events:none';
  video.style.objectPosition = position;
  video.muted = true;
  video.defaultMuted = true;
  video.loop = true;
  video.playsInline = true;
  video.preload = 'none';
  video.setAttribute('aria-hidden', 'true');
  video.setAttribute('disablepictureinpicture', '');
  const release = () => {
    if (!video.parentNode) return;
    video.remove();
    video.pause();
    video.removeAttribute('src');
    video.load();
  };
  video.addEventListener('playing', () => { video.style.opacity = '1'; });
  for (const event of ['waiting', 'stalled', 'pause']) {
    video.addEventListener(event, () => { video.style.opacity = '0'; });
  }
  video.addEventListener('error', release);
  container.appendChild(video);
  video.src = source;
  void video.play()?.catch(release);
  return release;
}

export function watchResultMotion(container, source, format, position, shouldPlay) {
  const doc = container.ownerDocument;
  const win = doc.defaultView;
  const reduced = win.matchMedia('(prefers-reduced-motion: reduce)');
  let stop;
  let pageActive = true;
  function sync() {
    const active = pageActive && !doc.hidden;
    if (shouldPlay(active, reduced.matches)) {
      stop ??= mountResultMotion(container, source, format, position);
    } else if (stop) {
      stop();
      stop = undefined;
    }
  }
  const leave = () => { pageActive = false; sync(); };
  const restore = () => { pageActive = true; sync(); };
  doc.addEventListener('visibilitychange', sync);
  reduced.addEventListener('change', sync);
  win.addEventListener('pagehide', leave);
  win.addEventListener('pageshow', restore);
  sync();
  return () => {
    stop?.();
    doc.removeEventListener('visibilitychange', sync);
    reduced.removeEventListener('change', sync);
    win.removeEventListener('pagehide', leave);
    win.removeEventListener('pageshow', restore);
  };
}
