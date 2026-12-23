/**
 * Routes:
 *   /            Figma "Flower metrics" animation (autoplay + interactive)
 *   /record      same animation + video export panel
 *   /ambient     nothing but the flower, dark, in gentle air: a seamless 20 s loop
 *   /lab         original glass texture lab (leva controls)
 *   /lab/record  original lab record studio
 */
const root = document.getElementById('root')
const path = window.location.pathname.replace(/\/+$/, '') || '/'

if (path === '/lab' || path.startsWith('/lab/')) {
  document.title = 'Iris · Glass Texture Lab'
  import('./lab/LabRoot.jsx').then((m) => m.mountLab(root))
} else if (path === '/ambient') {
  document.title = 'Iris · Ambient loop'
  import('./ambient/mount.js').then((m) => m.mountAmbient(root))
} else {
  import('./metrics/mount.jsx').then((m) => m.mountMetrics(root, { recordMode: path === '/record' }))
}
