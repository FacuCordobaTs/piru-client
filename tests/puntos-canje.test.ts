import { describe, expect, test } from 'bun:test'
import { costosCanje, esCanjeable, etiquetaPuntosCanje, puntosCanje, variantesCanjeables } from '../src/features/tienda/puntosCanje'

describe('puntos de canje por variante', () => {
    test('la variante sin costo propio hereda el del producto', () => {
        expect(puntosCanje({ puntosNecesarios: '300' }, { puntosNecesarios: null })).toBe(300)
        expect(puntosCanje({ puntosNecesarios: 300 }, { puntosNecesarios: 500 })).toBe(500)
        expect(puntosCanje({ puntosNecesarios: 300 }, { puntosNecesarios: 0 })).toBe(0)
    })
    test('canjeable si alguna variante lo es', () => {
        const producto = { puntosNecesarios: 0, variantes: [{ id: 1, puntosNecesarios: null }, { id: 2, puntosNecesarios: 450 }] }
        expect(esCanjeable(producto)).toBe(true)
        expect(variantesCanjeables(producto, producto.variantes).map((v) => v.id)).toEqual([2])
        expect(esCanjeable({ puntosNecesarios: 200, variantes: [{ puntosNecesarios: 0 }] })).toBe(false)
        expect(esCanjeable({ puntosNecesarios: 200, variantes: [] })).toBe(true)
    })
    test('etiqueta con "desde" sólo si los costos difieren', () => {
        const producto = { puntosNecesarios: 300, variantes: [{ puntosNecesarios: null }, { puntosNecesarios: 1200 }] }
        expect(costosCanje(producto)).toEqual([300, 1200])
        expect(etiquetaPuntosCanje(producto)).toBe('desde 300 pts')
        expect(etiquetaPuntosCanje({ puntosNecesarios: 300, variantes: [{ puntosNecesarios: null }] })).toBe('300 pts')
    })
})
