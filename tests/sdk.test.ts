import { describe, expect, test } from 'bun:test'
import {
    aplicarDemo,
    aplicarEscenario,
    claveLinea,
    leerLineasGuardadas,
    lineasCarrito,
    motivoBloqueo,
    normalizarTienda,
    puntosCanjeProducto,
    sinClave,
    validarItem,
    type RespuestaTienda,
} from '../src/sdk/datos'
import { hidratarCarrito } from '../src/features/tienda/carritoPaginas'
import type { ProductoTienda } from '../src/features/tienda/datos'
import { calcularTotalesCheckout, descuentoPuntosCheckout, itemsParaPedido, puntosDelPedido } from '../src/sdk/checkoutDatos'
import {
    esMio,
    idDeClaveGrupo,
    itemsPorPersona,
    leerItemsGrupo,
    leerPedidoGrupo,
    lineasDeGrupo,
    linkDelGrupo,
    mismaEleccion,
    payloadAgregar,
    TOKEN_GRUPO,
    totalGrupo,
    type ItemGrupo,
} from '../src/sdk/grupoDatos'

const respuesta = (): RespuestaTienda => ({
    restaurante: {
        id: 42,
        username: 'bronx',
        nombre: 'Bronx',
        imagenUrl: 'https://images.piru.app/logo.png',
        colorPrimario: '#EAC133',
        telefono: '342 487-9437',
        deliveryFee: '1900.00',
        tienda: { frase: 'Sabores Clásicos', productoDestacadoId: 2, instagram: '@bronx' },
        metodosPago: [{ id: 'cash', label: 'Efectivo' }],
        pausadoPorSuscripcion: false,
    },
    productos: [
        { id: 1, nombre: 'Papas', precio: '3000', categoria: 'Acompañamientos', categoriaOrden: 2, imagenUrl: null },
        {
            id: 2,
            nombre: 'Doble',
            precio: '10000',
            descuento: 10,
            categoria: 'Burgers',
            categoriaOrden: 1,
            imagenUrl: 'https://images.piru.app/doble.jpg',
            variantes: [
                { id: 21, nombre: 'Simple', precio: '8000' },
                { id: 22, nombre: 'Doble', precio: '10000' },
            ],
            agregados: [{ id: 5, nombre: 'Cheddar', precio: '700', grupo: 1 }],
            ingredientes: [{ id: 9, nombre: 'Cebolla' }],
            permiteNota: true,
        },
        { id: 3, nombre: 'Sin foto', precio: '9000', categoria: 'Burgers', categoriaOrden: 1 },
        { id: 4, nombre: 'Gorra', precio: '0', soloCanjePuntos: true, puntosNecesarios: '500' },
        { id: 5, nombre: 'Agua', precio: '1500', categoria: null },
    ],
    horarios: [],
})

describe('normalización de la tienda', () => {
    test('arma local, carta en orden y destacado', () => {
        const d = normalizarTienda(respuesta())
        expect(d.local).toMatchObject({ id: 42, nombre: 'Bronx', whatsapp: '3424879437', instagram: 'bronx', deliveryFee: 1900, abierto: true })
        expect(d.secciones.map((s) => s.nombre)).toEqual(['Burgers', 'Acompañamientos', 'Sin categoría'])
        expect(d.secciones[0].productos.map((p) => p.id)).toEqual([2, 3])
        expect(d.destacado?.id).toBe(2)
        expect(d.productos.find((p) => p.id === 2)).toMatchObject({ precioFinal: 9000, requiereOpciones: true, tieneOpciones: true })
        expect(d.productos.some((p) => p.id === 4)).toBe(false)
        expect(d.canjes).toEqual([]) // sin sistema de puntos no hay canjes
    })

    test('los escenarios de la vista previa cambian el estado sin tocar la respuesta real', () => {
        const real = respuesta()
        expect(normalizarTienda(aplicarEscenario(real, 'pausado')).local.pausado).toBe(true)
        expect(normalizarTienda(aplicarEscenario(real, 'cerrado')).local.abierto).toBe(false)
        expect(normalizarTienda(aplicarEscenario(real, 'sin-productos')).secciones).toEqual([])
        expect(normalizarTienda(aplicarEscenario(real, 'solo-canje')).canjes.length).toBe(3)
        expect(real.restaurante.pausadoPorSuscripcion).toBe(false)
    })

    test('la demo deja la tienda abierta, con club de ejemplo y el 10% de Martina', () => {
        const cerrada = respuesta()
        cerrada.restaurante.pausadoPorSuscripcion = true
        cerrada.horarios = [{ diaSemana: 1, horaApertura: '20:00:00', horaCierre: '23:00:00' }]
        const d = normalizarTienda(aplicarDemo(cerrada), new Date(), true)

        expect(d.local.abierto).toBe(true)
        expect(d.local.pausado).toBe(false)
        expect(d.local.sistemaPuntos).toBe(true)
        expect(d.local.configuracionPuntos).toMatchObject({ pesosPorPunto: 100, permiteCanjeDescuento: true })
        expect(d.productos.find((p) => p.id === 1)?.descuento).toBe(10)
        expect(d.productos.find((p) => p.id === 2)?.descuento).toBe(10)
        // La dirección de Martina, a unas cuadras del local (o del centro si no hay coordenadas).
        expect(d.checkout.demoDireccion).toMatchObject({ direccion: 'San Martín 1450' })
        expect(d.checkout.demoDireccion?.lat).toBeCloseTo(-31.6297, 3)
        // Sin `demo`, la dirección de la demo no se expone.
        expect(normalizarTienda(respuesta()).checkout.demoDireccion).toBeNull()
    })
})

describe('carrito del SDK', () => {
    const d = normalizarTienda(respuesta())
    const doble = d.productos.find((p) => p.id === 2)!

    test('exige variantes y valida opciones', () => {
        expect(validarItem(doble, { productoId: 2 })).toEqual({ ok: false, reason: 'requires-options' })
        expect(validarItem(doble, { productoId: 2, varianteId: 99 })).toEqual({ ok: false, reason: 'unavailable' })
        expect(validarItem(doble, { productoId: 2, varianteId: 22, agregados: [77] })).toEqual({ ok: false, reason: 'unavailable' })
        expect(validarItem(undefined, { productoId: 2 })).toEqual({ ok: false, reason: 'unavailable' })
        expect(validarItem(doble, { productoId: 2, varianteId: 22, agregados: [5], ingredientesExcluidos: [9], nota: ' bien cocida ' }).ok).toBe(true)
    })

    test('calcula el subtotal como la tienda estándar', () => {
        const v = validarItem(doble, { productoId: 2, varianteId: 21, agregados: [5], ingredientesExcluidos: [9], nota: 'x' })
        if (!v.ok) throw new Error()
        const lineas = lineasCarrito([{ ...v.linea, key: claveLinea(v.linea), cantidad: 2 }], d.productos)
        // (8000 - 10%) + 700 = 7900 por unidad
        expect(lineas[0]).toMatchObject({ precioUnitario: 7900, subtotal: 15800, subtotalFormatted: '$15.800', opciones: ['Simple', '+ Cheddar', 'Sin Cebolla', '“x”'] })
    })

    test('motivos de bloqueo', () => {
        const papas = lineasCarrito([{ productoId: 1, agregados: [], ingredientesExcluidos: [], key: '1', cantidad: 1 }], d.productos)
        expect(motivoBloqueo([], d.local)).toBe('empty')
        expect(motivoBloqueo(papas, d.local)).toBeNull()
        expect(motivoBloqueo(papas, { ...d.local, pausado: true })).toBe('paused')
        expect(motivoBloqueo(papas, { ...d.local, abierto: false })).toBe('closed')
        expect(motivoBloqueo(papas, { ...d.local, abierto: false, permiteProgramados: true })).toBeNull()
        const fantasma = lineasCarrito([{ productoId: 999, agregados: [], ingredientesExcluidos: [], key: 'x', cantidad: 1 }], d.productos)
        expect(motivoBloqueo(fantasma, d.local)).toBe('unavailable')
    })

    test('la misma combinación suma en la misma línea y lo guardado se valida al leer', () => {
        expect(claveLinea({ productoId: 2, varianteId: 21, agregados: [5, 3] })).toBe(claveLinea({ productoId: 2, varianteId: 21, agregados: [3, 5] }))
        expect(leerLineasGuardadas([{ productoId: 1, cantidad: 2 }, { productoId: -1, cantidad: 1 }, { productoId: 2, cantidad: 500 }, 'x']).length).toBe(1)
    })
})

describe('grupos de variantes extra', () => {
    const conCombo = (): RespuestaTienda => {
        const r = respuesta()
        r.productos.push({
            id: 6,
            nombre: 'Combo',
            precio: '0',
            descuento: 10,
            categoria: 'Combos',
            variantes: [{ id: 61, nombre: 'Para 4', precio: '20000' }],
            variantesSecundarias: [{ id: 62, nombre: 'La jackpot', precio: '1000' }],
            tituloVariantesSecundarias: 'Burger',
            gruposVariantesExtra: [
                { grupo: 4, titulo: 'Bebida', opciones: [{ id: 71, nombre: 'Bank', precio: '0' }, { id: 72, nombre: 'Greco', precio: 500 }] },
                { grupo: 3, titulo: 'Papas', opciones: [{ id: 81, nombre: 'Danny', precio: '1500.00' }, { id: 82, nombre: 'Clásicas', precio: '0' }] },
                { grupo: 5, titulo: 'Vacío', opciones: [] },
            ],
            agregados: [{ id: 5, nombre: 'Cheddar', precio: '700', grupo: 1 }],
        })
        return r
    }
    const d = normalizarTienda(conCombo())
    const combo = d.productos.find((p) => p.id === 6)!
    const base = { productoId: 6, varianteId: 61, varianteSecundariaId: 62 }

    test('normaliza los grupos en orden y descarta los vacíos', () => {
        expect(combo.gruposVariantesExtra.map((g) => [g.grupo, g.titulo, g.opciones.map((o) => o.precio)])).toEqual([
            [3, 'Papas', [1500, 0]],
            [4, 'Bebida', [0, 500]],
        ])
        expect(combo.requiereOpciones).toBe(true)
        // Un producto sin grupos extra sigue igual.
        expect(d.productos.find((p) => p.id === 2)!.gruposVariantesExtra).toEqual([])
    })

    test('exige una opción por grupo y rechaza ids ajenos o dos del mismo grupo', () => {
        expect(validarItem(combo, base)).toEqual({ ok: false, reason: 'requires-options' })
        expect(validarItem(combo, { ...base, variantesExtraIds: [81] })).toEqual({ ok: false, reason: 'requires-options' })
        expect(validarItem(combo, { ...base, variantesExtraIds: [81, 82, 71] })).toEqual({ ok: false, reason: 'unavailable' })
        expect(validarItem(combo, { ...base, variantesExtraIds: [81, 71, 999] })).toEqual({ ok: false, reason: 'unavailable' })
        const v = validarItem(combo, { ...base, variantesExtraIds: [72, 81] })
        expect(v.ok && v.linea.variantesExtraIds).toEqual([81, 72])
    })

    test('el precio suma los extra a la base (con descuento) y la línea los lista en orden', () => {
        const v = validarItem(combo, { ...base, variantesExtraIds: [72, 81], agregados: [5] })
        if (!v.ok) throw new Error()
        const [linea] = lineasCarrito([{ ...v.linea, key: claveLinea(v.linea), cantidad: 2 }], d.productos)
        // (20000 + 1000 + 1500 + 500) × 0,9 + 700 = 21400
        expect(linea).toMatchObject({ precioUnitario: 21400, subtotal: 42800, opciones: ['Para 4', 'La jackpot', 'Danny', 'Greco', '+ Cheddar'] })
    })

    test('otra elección extra es otra línea; el orden de los ids no importa', () => {
        expect(claveLinea({ ...base, variantesExtraIds: [81, 72] })).toBe(claveLinea({ ...base, variantesExtraIds: [72, 81] }))
        expect(claveLinea({ ...base, variantesExtraIds: [81, 72] })).not.toBe(claveLinea({ ...base, variantesExtraIds: [81, 71] }))
        // Sin grupos extra la clave no cambia.
        expect(claveLinea({ productoId: 2, varianteId: 21 })).toBe('2|21||||')
    })

    test('se guarda, viaja al checkout y al carrito compartido', () => {
        const [guardada] = leerLineasGuardadas([{ ...base, variantesExtraIds: [81, 72], cantidad: 1 }])
        expect(guardada.variantesExtraIds).toEqual([81, 72])
        expect(sinClave(guardada).variantesExtraIds).toEqual([81, 72])
        const [item] = itemsParaPedido([guardada], d.productos)
        expect(item.variantesExtraIds).toEqual([81, 72])

        const productos = conCombo().productos as unknown as ProductoTienda[]
        const { items, descartados } = hidratarCarrito(
            [
                { ...base, cantidad: 1, variantesExtraIds: [72, 81] },
                { ...base, cantidad: 1, variantesExtraIds: [81] },
            ],
            productos
        )
        expect(descartados).toBe(1)
        expect(items[0]).toMatchObject({ nombre: 'Combo - Para 4 · La jackpot · Danny · Greco', precio: '20700.00' })
        expect(items[0].variantesExtra?.map((v) => v.id)).toEqual([81, 72])
    })

    test('la sala manda y lee los grupos extra', () => {
        const v = validarItem(combo, { ...base, variantesExtraIds: [81, 72] })
        if (!v.ok) throw new Error()
        const payload = payloadAgregar(combo, v.linea, 1, { nombre: 'Facu', telefono: '' })
        expect(payload).toMatchObject({ precioUnitario: '20700.00', variantesExtraIds: [81, 72] })
        const [leido] = leerItemsGrupo([{ id: 1, productoId: 6, cantidad: 1, precioUnitario: '20700', varianteId: 61, varianteSecundariaId: 62, variantesExtra: payload.variantesExtra }])
        expect(leido.variantesExtra.map((x) => x.nombre)).toEqual(['Danny', 'Greco'])
        expect(mismaEleccion(leido, v.linea)).toBe(true)
    })
})

describe('canje de productos con puntos', () => {
    // La Doble se canjea: Simple con el costo del producto (900), Doble con costo propio (1200).
    const conPuntos = (): RespuestaTienda => {
        const r = respuesta()
        r.restaurante.sistemaPuntos = true
        r.productos = r.productos.map((p) =>
            p.id === 2
                ? {
                      ...p,
                      puntosNecesarios: '900',
                      variantes: [
                          { id: 21, nombre: 'Simple', precio: '8000', puntosNecesarios: null },
                          { id: 22, nombre: 'Doble', precio: '10000', puntosNecesarios: 1200 },
                      ],
                  }
                : p
        )
        return r
    }
    const d = normalizarTienda(conPuntos())
    const doble = d.productos.find((p) => p.id === 2)!
    const gorra = d.canjes.find((p) => p.id === 4)!

    test('el costo sigue la regla de variantes del backend', () => {
        expect(puntosCanjeProducto(doble, 21)).toBe(900)
        expect(puntosCanjeProducto(doble, 22)).toBe(1200)
        expect(puntosCanjeProducto(doble)).toBe(900) // el más barato
        expect(puntosCanjeProducto(doble, 99)).toBe(0)
        expect(puntosCanjeProducto(d.productos.find((p) => p.id === 1)!)).toBe(0)
    })

    test('un canje vale $0, usa los puntos de su variante y es otra línea', () => {
        const v = validarItem(doble, { productoId: 2, varianteId: 22, canje: true })
        if (!v.ok) throw new Error()
        expect(v.linea.canje).toBe(true)
        expect(claveLinea(v.linea)).not.toBe(claveLinea({ ...v.linea, canje: undefined }))
        const [linea] = lineasCarrito([{ ...v.linea, key: claveLinea(v.linea), cantidad: 2 }], d.productos)
        expect(linea).toMatchObject({ canje: true, puntos: 2400, precioUnitario: 0, subtotal: 0, disponible: true })
    })

    test('un canje no lleva extras pagos, ni productos sin costo, ni club apagado', () => {
        expect(validarItem(doble, { productoId: 2, varianteId: 21, agregados: [5], canje: true })).toEqual({ ok: false, reason: 'unavailable' })
        expect(validarItem(d.productos.find((p) => p.id === 1)!, { productoId: 1, canje: true })).toEqual({ ok: false, reason: 'unavailable' })
        expect(validarItem(doble, { productoId: 2, varianteId: 21, canje: true }, false)).toEqual({ ok: false, reason: 'unavailable' })
        expect(validarItem(doble, { productoId: 2, canje: true })).toEqual({ ok: false, reason: 'requires-options' })
    })

    test('un producto sólo de canje se suma únicamente como canje', () => {
        expect(validarItem(gorra, { productoId: 4 })).toEqual({ ok: false, reason: 'unavailable' })
        expect(validarItem(gorra, { productoId: 4, canje: true }).ok).toBe(true)
    })

    test('el canje sobrevive a la recarga y viaja al backend como esCanjePuntos', () => {
        const v = validarItem(doble, { productoId: 2, varianteId: 22, ingredientesExcluidos: [9], canje: true })
        if (!v.ok) throw new Error()
        const guardada = { ...v.linea, key: claveLinea(v.linea), cantidad: 1 }
        const [leida] = leerLineasGuardadas(JSON.parse(JSON.stringify([sinClave(guardada)])))
        expect(leida).toMatchObject({ canje: true, varianteId: 22, key: guardada.key })
        // Aunque una línea vieja traiga extras, el pedido de un canje sale sin ellos.
        const [item] = itemsParaPedido([{ ...leida, agregados: [5] }], d.productos)
        expect(item).toMatchObject({ productoId: 2, varianteId: 22, agregados: [], ingredientesExcluidos: [9], esCanjePuntos: true })
    })

    test('los canjes del pedido van antes que el envío y el descuento', () => {
        expect(puntosDelPedido(3000, 1200)).toEqual({ libres: 1800, faltan: 0 })
        expect(puntosDelPedido(1000, 1200)).toEqual({ libres: 0, faltan: 200 })
        expect(puntosDelPedido(null, 0)).toEqual({ libres: 0, faltan: 0 })
        expect(puntosDelPedido(500, 0)).toEqual({ libres: 500, faltan: 0 })
    })
})

describe('checkout de Páginas', () => {
    test('hidrata con el catálogo real y descarta lo que ya no existe', () => {
        const productos = respuesta().productos as unknown as ProductoTienda[]
        const { items, descartados } = hidratarCarrito(
            [
                { productoId: 2, cantidad: 2, varianteId: 22, agregados: [5], ingredientesExcluidos: [9], nota: 'sin sal' },
                { productoId: 2, cantidad: 1 }, // falta la variante
                { productoId: 999, cantidad: 1 },
                { productoId: 4, cantidad: 1 }, // sólo canje
            ],
            productos
        )
        expect(descartados).toBe(3)
        expect(items).toHaveLength(1)
        expect(items[0]).toMatchObject({ productoId: 2, nombre: 'Doble - Doble', precio: '9700.00', cantidad: 2, ingredientesExcluidosNombres: ['Cebolla'], nota: 'sin sal', esCanjePuntos: false })
    })

    test('arma el pedido con los extras del catálogo, no con precios del sitio', () => {
        const d = normalizarTienda(respuesta())
        const [item] = itemsParaPedido(
            [{ productoId: 2, cantidad: 2, varianteId: 22, agregados: [5], ingredientesExcluidos: [9], nota: 'sin sal', key: 'k' }],
            d.productos
        )
        expect(item).toEqual({
            productoId: 2,
            cantidad: 2,
            varianteId: 22,
            agregados: [{ id: 5, nombre: 'Cheddar', precio: '700' }],
            ingredientesExcluidos: [9],
            nota: 'sin sal',
            esCanjePuntos: false,
        })
    })

    test('los puntos y el total respetan la regla del backend', () => {
        const base = { permiteCanjeEnvioGratis: true, permiteCanjeDescuento: true, puntosEnvioGratis: 300, descuentoPuntosCosto: 500, descuentoMontoMinimo: 0, descuentoTope: 0 }
        expect(descuentoPuntosCheckout({ ...base, activo: true, descuentoTipo: 'fijo', descuentoValor: 500 }, 10000)).toBe(500)
        expect(descuentoPuntosCheckout({ ...base, activo: true, descuentoTipo: 'porcentaje', descuentoValor: 10, descuentoTope: 300 }, 10000)).toBe(300)
        expect(descuentoPuntosCheckout({ ...base, activo: true, descuentoTipo: 'fijo', descuentoValor: 500, descuentoMontoMinimo: 12000 }, 10000)).toBe(0)
        expect(descuentoPuntosCheckout(null, 10000)).toBe(0)

        expect(calcularTotalesCheckout({ itemsTotal: 10000, deliveryFee: 1900, canjeEnvio: false, descuentoPuntos: 500, descuento: 200 })).toMatchObject({
            subtotal: 10000,
            envio: 1900,
            descuentoPuntos: 500,
            descuento: 200,
            total: 11200,
        })
        expect(calcularTotalesCheckout({ itemsTotal: 10000, deliveryFee: 1900, canjeEnvio: true, descuentoPuntos: 500, descuento: 0 }).total).toBe(9500)
    })
})

describe('pedido en grupo de Páginas', () => {
    const datos = normalizarTienda(respuesta())
    const doble = datos.productos.find((p) => p.id === 2)!
    const yo = { nombre: 'Facu', telefono: '5493424879437' }
    const item = (extra: Partial<ItemGrupo> = {}): ItemGrupo => ({
        id: 7,
        productoId: 2,
        clienteNombre: 'Facu',
        clienteTelefono: '3424879437',
        cantidad: 2,
        precioUnitario: '9700.00',
        nombreProducto: 'Doble - Doble',
        imagenUrl: null,
        ingredientesExcluidos: [9],
        ingredientesExcluidosNombres: ['Cebolla'],
        agregados: [{ id: 5, nombre: 'Cheddar', precio: '700.00' }],
        nota: null,
        varianteId: 22,
        varianteNombre: 'Doble',
        varianteSecundariaId: null,
        varianteSecundariaNombre: null,
        variantesExtra: [],
        ...extra,
    })

    test('lee los ítems de la sala y descarta lo que no tiene forma', () => {
        const [leido, ...resto] = leerItemsGrupo([
            { id: 7, productoId: 2, clienteNombre: ' Ana ', cantidad: 1, precioUnitario: '9700', agregados: [{ id: 5, nombre: 'Cheddar', precio: 700 }, { nombre: 'sin id' }] },
            { id: 0, productoId: 2, cantidad: 1 },
            'basura',
        ])
        expect(resto).toHaveLength(0)
        expect(leido.clienteNombre).toBe('Ana')
        expect(leido.precioUnitario).toBe('9700.00')
        expect(leido.agregados).toEqual([{ id: 5, nombre: 'Cheddar', precio: '700.00' }])
        expect(leerItemsGrupo(null)).toEqual([])
    })

    test('reconoce lo mío por celular (con o sin 54 9) y, sin celular, por nombre', () => {
        expect(esMio(item(), yo)).toBe(true)
        expect(esMio(item({ clienteTelefono: '3415550000' }), yo)).toBe(false)
        expect(esMio(item({ clienteTelefono: null, clienteNombre: ' facú ' }), yo)).toBe(true)
        expect(esMio(item({ clienteTelefono: null, clienteNombre: 'Ana' }), yo)).toBe(false)
    })

    test('la misma elección suma cantidad; otra variante o nota es otro ítem', () => {
        const linea = { productoId: 2, varianteId: 22, agregados: [5], ingredientesExcluidos: [9] }
        expect(mismaEleccion(item(), linea)).toBe(true)
        expect(mismaEleccion(item(), { ...linea, varianteId: 21 })).toBe(false)
        expect(mismaEleccion(item(), { ...linea, nota: 'bien cocida' })).toBe(false)
        expect(mismaEleccion(item(), { ...linea, agregados: [] })).toBe(false)
    })

    test('AGREGAR_ITEM lleva el precio como la tienda estándar: descuento a la base, extras aparte', () => {
        const linea = { productoId: 2, varianteId: 22, agregados: [5], ingredientesExcluidos: [9], nota: 'sin sal' }
        const payload = payloadAgregar(doble, linea, 2, yo)
        expect(payload).toMatchObject({
            productoId: 2,
            clienteNombre: 'Facu',
            clienteTelefono: '5493424879437',
            cantidad: 2,
            precioUnitario: '9700.00',
            varianteId: 22,
            varianteNombre: 'Doble',
            agregados: [{ id: 5, nombre: 'Cheddar', precio: '700.00' }],
            ingredientesExcluidos: [9],
            nota: 'sin sal',
        })
    })

    test('los ítems de la sala son líneas del carrito del sitio', () => {
        const [linea] = lineasDeGrupo([item()], datos.productos)
        expect(linea).toMatchObject({
            key: 'grupo-7',
            productoId: 2,
            nombre: 'Doble',
            cantidad: 2,
            opciones: ['Doble', '+ Cheddar', 'Sin Cebolla'],
            precioUnitario: 9700,
            subtotal: 19400,
            disponible: true,
            canje: false,
        })
        expect(idDeClaveGrupo(linea.key)).toBe(7)
        expect(idDeClaveGrupo('2|22||')).toBeNull()
        // Sin la carta, el nombre sale de la sala sin las variantes pegadas.
        const [sinCarta] = lineasDeGrupo([item()], null)
        expect(sinCarta.nombre).toBe('Doble')
        expect(sinCarta.opciones).toEqual(['Doble', '+ Cheddar', 'Sin Cebolla'])
        // Un producto que se dio de baja deja de estar disponible: bloquea el checkout.
        const [baja] = lineasDeGrupo([item({ productoId: 999 })], datos.productos)
        expect(baja.disponible).toBe(false)
        expect(motivoBloqueo([baja], datos.local)).toBe('unavailable')
        expect(totalGrupo([item(), item({ id: 8, cantidad: 1, precioUnitario: '3000' })])).toBe(22400)
    })

    test('agrupa por persona, primero lo mío', () => {
        const grupos = itemsPorPersona([item({ id: 1, clienteNombre: 'Ana', clienteTelefono: '3415550000' }), item({ id: 2 })], yo)
        expect(grupos.map((g) => [g.nombre, g.mio, g.total])).toEqual([
            ['Facu', true, 19400],
            ['Ana', false, 19400],
        ])
    })

    test('el pedido creado sólo trae los datos de entrega para quien pagó', () => {
        const bruto = {
            pedidoId: 55,
            tipoPedido: 'delivery',
            total: '23300.00',
            nombreCliente: 'Facu',
            telefono: '3424879437',
            direccion: 'San Martín 1234',
            metodoPago: 'cash',
            items: [{ productoId: 2, nombre: 'Doble - Doble', cantidad: 2, precio: '9700.00', clienteNombre: 'Ana' }],
        }
        const ajeno = leerPedidoGrupo(bruto, false)!
        expect(ajeno.pedidoId).toBe(55)
        expect(ajeno.total).toBe(23300)
        expect(ajeno.items[0]).toMatchObject({ productoId: 2, nombre: 'Doble - Doble', cantidad: 2, precio: 9700, clienteNombre: 'Ana' })
        expect('direccion' in ajeno).toBe(false)
        expect(JSON.stringify(ajeno)).not.toContain('3424879437')
        expect(leerPedidoGrupo(bruto, true)?.direccion).toBe('San Martín 1234')
        expect(leerPedidoGrupo({ total: 1 }, true)).toBeNull()
    })

    test('el link para sumarse es la misma página con ?grupo=', () => {
        const token = '0b7f1c2e-9a3d-4c5b-8e6f-1a2b3c4d5e6f'
        expect(linkDelGrupo('https://pruebaa.piru.app', '/', token)).toBe(`https://pruebaa.piru.app/?grupo=${token}`)
        expect(linkDelGrupo('https://pruebaa.piru.app', '/carta', token)).toBe(`https://pruebaa.piru.app/carta?grupo=${token}`)
        expect(TOKEN_GRUPO.test(token)).toBe(true)
        expect(TOKEN_GRUPO.test('admin')).toBe(false)
    })
})
