(function() {
  const style = document.createElement('style')
  style.textContent = `
    #offline-banner { display: none; position: fixed; top: 0; left: 0; right: 0; z-index: 9999;
      background: #fef2f2; color: #991b1b; text-align: center; padding: 8px; font-size: 13px;
      font-family: system-ui, sans-serif; border-bottom: 1px solid #fecaca; }
  `
  document.head.appendChild(style)

  const banner = document.createElement('div')
  banner.id = 'offline-banner'
  banner.textContent = 'You are offline. Changes will sync when you reconnect.'
  document.body.prepend(banner)

  window.addEventListener('online', () => { banner.style.display = 'none' })
  window.addEventListener('offline', () => { banner.style.display = 'block' })
})()
