/**
 * Despliega el runtime de Páginas de punta a punta y verifica que quedó en vivo:
 *
 *   bun scripts/desplegar-runtime.ts [--sitio=sinatra]
 *
 * 1. `build-runtime.ts`: compila el runtime, regenera los hashes del Worker y `preview.html` del editor.
 * 2. `subir-runtime.ts`: sube los módulos a R2 (los sitios publicados los leen de ahí).
 * 3. `wrangler deploy` del Worker (`cloudflare/`): los sitios pasan a pedir `sdk.js?h=<hash nuevo>`.
 * 4. `bun run deploy` de `sitios/`: el editor (pages.piru.app) y su vista previa con el runtime nuevo.
 * 5. Verifica que la vista previa del editor apunte a los hashes nuevos y que lo que sirve
 *    pages.piru.app sea byte a byte lo compilado; con `--sitio`, también que ese sitio publicado
 *    pida el `sdk.js` nuevo.
 *
 * Usa las sesiones de wrangler de esta máquina. Se corta en el primer paso que falla.
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'

const raiz = path.resolve(import.meta.dir, '..')
const sitios = path.resolve(raiz, '../sitios')
const sitio = process.argv.find((a) => a.startsWith('--sitio='))?.slice('--sitio='.length)

function correr(titulo: string, comando: string[], cwd: string) {
    console.log(`\n▸ ${titulo}`)
    const proc = Bun.spawnSync(comando, { cwd, stdout: 'inherit', stderr: 'inherit' })
    if (proc.exitCode !== 0) {
        console.error(`✗ Falló: ${titulo}. No se siguió con los pasos de después.`)
        process.exit(1)
    }
}

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Reintenta hasta ~2 minutos: Pages y el Worker tardan unos segundos en propagarse. */
async function verificar(titulo: string, chequeo: () => Promise<string | null>) {
    let error: string | null = null
    for (let intento = 0; intento < 24; intento++) {
        error = await chequeo().catch((e) => String(e))
        if (!error) return console.log(`✓ ${titulo}`)
        await esperar(5000)
    }
    console.error(`✗ ${titulo}: ${error}`)
    process.exit(1)
}

correr('Compilar el runtime', ['bun', 'scripts/build-runtime.ts'], raiz)
const { hashes } = JSON.parse(readFileSync(path.join(raiz, 'dist-runtime/v1/manifest.json'), 'utf8')) as { hashes: Record<string, string> }
const sha = (texto: string) => createHash('sha256').update(texto).digest('hex').slice(0, 16)

correr('Subir los módulos a R2', ['bun', 'scripts/subir-runtime.ts'], raiz)
correr('Desplegar el Worker de los sitios', ['bunx', 'wrangler', 'deploy'], path.join(raiz, 'cloudflare'))
correr('Desplegar el editor (pages.piru.app)', ['bun', 'run', 'deploy'], sitios)

console.log('\n▸ Verificar')
await verificar('La vista previa del editor pide el runtime nuevo', async () => {
    const html = await fetch('https://pages.piru.app/_piru/preview', { cache: 'no-store' }).then((r) => r.text())
    const faltan = ['sdk.js', 'preview.js'].filter((m) => !html.includes(`${m}?h=${hashes[m]}`))
    return faltan.length ? `todavía no apunta a ${faltan.join(', ')} nuevos` : null
})
await verificar('pages.piru.app sirve el runtime compilado', async () => {
    for (const modulo of ['sdk.js', 'preview.js']) {
        const codigo = await fetch(`https://pages.piru.app/_piru/runtime/v1/${modulo}?h=${hashes[modulo]}`).then((r) => r.text())
        if (sha(codigo) !== hashes[modulo]) return `${modulo} no coincide con lo compilado`
    }
    return null
})
if (sitio) {
    await verificar(`${sitio}.piru.app pide el sdk.js nuevo`, async () => {
        const html = await fetch(`https://${sitio}.piru.app/`, { cache: 'no-store' }).then((r) => r.text())
        return html.includes(`sdk.js?h=${hashes['sdk.js']}`) ? null : 'el Worker todavía sirve el hash anterior'
    })
}
console.log(`\n✓ Runtime desplegado (sdk.js ${hashes['sdk.js']}).`)
