import { matchPrecache } from 'workbox-precaching'
import { registerRoute } from 'workbox-routing'
import { freshPage, isAppReload } from './reload'

declare const __BRANDED__: boolean

if (__BRANDED__) {
  registerRoute(isAppReload, ({ request }) => freshPage(request, matchPrecache))
}
