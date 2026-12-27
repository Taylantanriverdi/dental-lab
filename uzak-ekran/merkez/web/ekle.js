document.getElementById('indir').href = location.pathname.replace(/\/$/, '') + '/UzakEkran-Kur.exe';
if (!/Windows/.test(navigator.userAgent)) {
  document.getElementById('win').hidden = true; document.getElementById('tel').hidden = false;
  document.getElementById('gonder').onclick = async e => {
    try { if (navigator.share) await navigator.share({ url: location.href }); else { await navigator.clipboard.writeText(location.href); e.target.textContent = 'Link kopyalandı'; } } catch {}
  };
}
