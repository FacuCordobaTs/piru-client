import { describe, expect, test } from 'bun:test'
import { htmlVistaPrevia } from '../scripts/build-runtime'

const HASHES = Object.fromEntries(
    ['react', 'react-jsx-runtime', 'react-dom', 'react-dom-client', 'motion', 'react-router', 'sdk', 'demo', 'lucide', 'preview'].map((m, i) => [
        `${m}.js`,
        `h${i}`.padEnd(16, '0'),
    ])
)

describe('vista previa del editor', () => {
    test('cada módulo del runtime va con su hash: un deploy nuevo no queda tapado por la caché', () => {
        const html = htmlVistaPrevia(HASHES)
        const mapa = JSON.parse(html.match(/<script type="importmap">(.*?)<\/script>/)![1]).imports as Record<string, string>
        expect(Object.keys(mapa).sort()).toEqual(
            ['@piru/demo', '@piru/tienda', 'lucide-react', 'motion/react', 'react', 'react-dom', 'react-dom/client', 'react-router', 'react/jsx-runtime'].sort()
        )
        for (const url of Object.values(mapa)) expect(url).toMatch(/^\/_piru\/runtime\/v1\/[a-z-]+\.js\?h=[0-9a-z]{16}$/)
        expect(mapa['@piru/tienda']).toBe(`/_piru/runtime/v1/sdk.js?h=${HASHES['sdk.js']}`)
        expect(html).toContain(`<script type="module" src="/_piru/runtime/v1/preview.js?h=${HASHES['preview.js']}"></script>`)
    })

    test('sin el hash de un módulo no se arma (mejor fallar el build que servir un runtime viejo)', () => {
        const incompletos = { ...HASHES }
        delete incompletos['sdk.js']
        expect(() => htmlVistaPrevia(incompletos)).toThrow('sdk.js')
    })
})
