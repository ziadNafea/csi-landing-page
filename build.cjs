const fs = require('node:fs')
const crypto = require('node:crypto')
const sharp = require('sharp')
const woff = require('wawoff2')
const assert = require('node:assert/strict')
process.chdir(__dirname)
const local = process.argv.includes('--local') && !process.env.VERCEL
const preview = process.env.VERCEL_ENV === 'preview'
if (fs.existsSync('dist')) throw Error('Use a fresh output directory')
fs.mkdirSync('dist')
// Standard Vercel protection excludes the production domain. Ship no course files there.
if (!local && !preview) {
  fs.writeFileSync('dist/404.html','<!doctype html><meta name="robots" content="noindex"><title>404</title>Not found')
  process.exit(0)
}
fs.mkdirSync('dist/assets')
const cache = new Map()
function asset(type, data, ext) {
  const hash = crypto.createHash('sha256').update(data).digest('hex').slice(0,16)
  const file = 'assets/'+type+'-'+hash+'.'+ext
  fs.writeFileSync('dist/'+file,data)
  return file
}
async function convert(mime, data, role) {
  if (mime === 'font/ttf') return asset('font',await woff.compress(data),'woff2')
  if (mime === 'video/mp4') return asset('hero',data,'mp4')
  if (mime === 'text/javascript') return asset('three',data,'js')
  const image = sharp(data)
  if (role === 'lesson') {
    const paths = []
    for (const width of [900,1448]) {
      const bytes = await image.clone().resize({width,withoutEnlargement:true}).webp({quality:91,smartSubsample:true,effort:5}).toBuffer()
      paths.push(asset('lesson',bytes,'webp'))
    }
    return paths[1]+'" srcset="'+paths[0]+' 900w, '+paths[1]+' 1448w" sizes="(max-width:900px) 100vw, 58vw'
  }
  const bytes = await image.webp({lossless:true,effort:5}).toBuffer()
  const decoded = await sharp(bytes).removeAlpha().raw().toBuffer()
  assert(decoded.equals(await sharp(data).removeAlpha().raw().toBuffer()),'lossless check')
  return asset(role,bytes,'webp')
}
async function build(en) {
  const html = fs.readFileSync(en?'CSI-v6-en.html':'CSI-v6.html','utf8')
  let output='', cursor=0, library='', poster=''
  for (const match of html.matchAll(/data:(font\/ttf|image\/(?:png|jpeg)|video\/mp4|text\/javascript);base64,([A-Za-z0-9+/=]+)/g)) {
    const [,mime,base64]=match
    const before=html.slice(cursor,match.index)
    const role = before.endsWith('poster="') || before.endsWith('otherPoster="') ? 'poster' : before.slice(-180).includes('scene-photo') ? 'lesson':'logo'
    const data=Buffer.from(base64,'base64')
    const key=crypto.createHash('sha256').update(data).digest('hex')
    if(!cache.has(key)) cache.set(key,await convert(mime,data,role))
    const file=cache.get(key)
    if(mime==='text/javascript') library=file
    if(before.endsWith('poster="')) poster=file
    output+=before+file
    cursor=match.index+match[0].length
  }
  output+=html.slice(cursor)
  assert(library && poster && output.length < 300000)
  assert.equal(output.match(/srcset=/g).length,5)
  output=output.replace('CSI-v6-en.html','en.html').replace('CSI-v6.html','index.html')
    .replace('</head>','<link rel="preload" as="image" fetchpriority="high" href="'+poster+'"></head>')
    .replaceAll('<img class="emblem"','<img class="emblem" loading="lazy" decoding="async"')
    .replaceAll('loading="lazy" alt=""','loading="lazy" decoding="async" alt=""')
    .replace(/<div class="lesson-images">([\s\S]*?)<\/div>/, (original,photos) =>
      '<noscript>'+original+'</noscript><div class="lesson-images"><template>'+photos+'</template></div>'+
      '<script>(()=>{const gallery=document.querySelector(".lesson-images"),photos=gallery.querySelector("template");'+
      'function load(){gallery.replaceChildren(photos.content)}'+
      'if(!window.IntersectionObserver)return load();'+
      'new IntersectionObserver(([e],observer)=>{if(e.isIntersecting){observer.disconnect();load()}},{rootMargin:"500px"}).observe(gallery)})()</script>')
    .replace('<script src="'+library+'"></script>','')
    .replace('obs.disconnect();scene()', 'obs.disconnect();const lib=document.createElement("script");lib.src="'+library+'";lib.onload=scene;document.head.append(lib)')
    .replace('Math.min(devicePixelRatio,1.5)','Math.min(devicePixelRatio,innerWidth<700?1.2:1.5)')
    .replace('for(let apply of translations)apply()', 'if(changed)for(let apply of translations)apply()')
    .replace("if(a===current)a.setAttribute('aria-current','location');else a.removeAttribute('aria-current')",
      "if(a===current){if(!a.hasAttribute('aria-current'))a.setAttribute('aria-current','location')}else if(a.hasAttribute('aria-current'))a.removeAttribute('aria-current')")
    .replace("ring.style.left=e.clientX+'px';ring.style.top=e.clientY+'px'",
      "ring.style.translate=(e.clientX-11)+'px '+(e.clientY-11)+'px'")
    .replace('document.fonts.ready.then(labels)', `document.fonts.ready.then(labels);
      new IntersectionObserver(([e])=>{
        for(const row of specialties.children)row.style.animationPlayState=e.isIntersecting?'':'paused'
      }).observe(specialties)`)
    .replace('!navigator.connection?.saveData','!navigator.connection?.saveData && !/2g/.test(navigator.connection?.effectiveType||"")')
  assert(output.includes('lib.onload=scene'))
  fs.writeFileSync(en?'dist/en.html':'dist/index.html',output)
}
build(false).then(()=>build(true)).catch(e=>{console.error(e);process.exitCode=1})
