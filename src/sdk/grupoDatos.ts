/**
 * Cuentas puras del pedido en grupo de Páginas (`grupo.ts`): leer lo que manda la sala, decidir
 * qué ítems son de quién, traducirlos a líneas del carrito del sitio y armar lo que se manda al
 * WebSocket. Sin React ni navegador, para poder probarlas (`tests/sdk.test.ts`).
 *
 * El protocolo es el de la sala de la tienda estándar (`backend/src/index.ts`, `/ws/:token`, y
 * `websocket/manager.ts`): los ítems viven en memoria del servidor mientras haya alguien conectado
 * y el backend crea el pedido unificado cuando todos confirman.
 */
import { formatoPesos } from '@/lib/tienda'
import { describirLinea, opcionesExtra, precioUnitario, type LineaGuardada, type ProductoBase } from './datos'
import type { LineaCarrito } from './tipos'

export type AgregadoGrupo = { id: number; nombre: string; precio: string }

/** Opción elegida de un grupo de variantes extra (3, 4…), como la guarda la sala. */
export type VarianteExtraGrupo = { grupo: number; id: number; nombre: string; precio: string }

/** Un ítem de la sala tal como lo guarda el servidor. */
export type ItemGrupo = {
    id: number
    productoId: number
    clienteNombre: string
    clienteTelefono: string | null
    cantidad: number
    /** Decimal como string, con extras y descuento incluidos. */
    precioUnitario: string
    nombreProducto: string
    imagenUrl: string | null
    ingredientesExcluidos: number[]
    ingredientesExcluidosNombres: string[]
    agregados: AgregadoGrupo[]
    nota: string | null
    varianteId: number | null
    varianteNombre: string | null
    varianteSecundariaId: number | null
    varianteSecundariaNombre: string | null
    /** Grupos extra en orden de grupo; [] si no hay. */
    variantesExtra: VarianteExtraGrupo[]
}

export type PersonaGrupo = { id: string; nombre: string }

export type ConfirmacionGrupo = {
    iniciadaPor: string
    iniciadaPorNombre: string
    confirmaciones: { clienteId: string; nombre: string; confirmado: boolean }[]
}

/** Quién soy en la sala: con mi celular (o, si un ítem no lo trae, mi nombre) reconozco lo mío. */
export type Participante = { nombre: string; telefono: string }

/** `SALA_PEDIDO_CREADO` / `order-created`: el pedido unificado que creó el backend. */
export type PedidoGrupo = {
    pedidoId: number
    tipoPedido: 'delivery' | 'takeaway'
    total: number
    montoDescuento: number
    deliveryFee: number
    metodoPago: string
    aliasDinamico: string | null
    cvuDinamico: string | null
    transferenciaAliasDestino: string | null
    whatsappDestino: string | null
    zonaNombre: string | null
    items: {
        productoId: number | null
        nombre: string
        cantidad: number
        precio: number
        clienteNombre: string
        agregados: AgregadoGrupo[]
        sin: string[]
        nota: string | null
    }[]
    /** Quién completó los datos y paga (el que pidió confirmar). */
    responsable?: string | null
    /** Sólo para quien completó el checkout (y en memoria): los datos de entrega del pedido. */
    nombreCliente?: string
    direccion?: string | null
}

const texto = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const entero = (v: unknown): number | null => {
    const n = Number(v)
    return Number.isSafeInteger(n) && n > 0 ? n : null
}
const decimal = (v: unknown): number => {
    const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''))
    return Number.isFinite(n) ? n : 0
}
export const soloDigitos = (v: string | null | undefined) => (v ?? '').replace(/\D/g, '')

/** Mismo criterio que el backend (`normalizarNombreComensal`): sin mayúsculas, tildes ni espacios de más. */
export function normalizarNombre(nombre: string | null | undefined): string {
    return (nombre ?? '')
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toLocaleLowerCase('es')
        .replace(/\s+/g, ' ')
        .trim()
}

function agregados(bruto: unknown): AgregadoGrupo[] {
    if (!Array.isArray(bruto)) return []
    return bruto.flatMap((a) => {
        const r = (a ?? {}) as Record<string, unknown>
        const id = entero(r.id)
        const nombre = texto(r.nombre)
        return id && nombre ? [{ id, nombre, precio: decimal(r.precio).toFixed(2) }] : []
    })
}

/** `variantesExtra: [{ grupo, id, nombre, precio }]`; si sólo vienen `variantesExtraIds`, quedan sin nombre. */
function variantesExtra(snapshot: unknown, ids: unknown): VarianteExtraGrupo[] {
    const lista = Array.isArray(snapshot)
        ? snapshot.flatMap((v, i) => {
              const r = (v ?? {}) as Record<string, unknown>
              const id = entero(r.id)
              return id ? [{ grupo: entero(r.grupo) ?? 3 + i, id, nombre: texto(r.nombre) ?? '', precio: decimal(r.precio).toFixed(2) }] : []
          })
        : numeros(ids).map((id, i) => ({ grupo: 3 + i, id, nombre: '', precio: '0.00' }))
    return lista.sort((a, b) => a.grupo - b.grupo)
}

const numeros = (bruto: unknown): number[] => (Array.isArray(bruto) ? bruto.map(entero).filter((n): n is number => n !== null) : [])
const textos = (bruto: unknown): string[] => (Array.isArray(bruto) ? bruto.map(texto).filter((s): s is string => s !== null) : [])

/** Lee los ítems que manda la sala y descarta lo que no tiene forma de ítem. */
export function leerItemsGrupo(bruto: unknown): ItemGrupo[] {
    if (!Array.isArray(bruto)) return []
    return bruto.slice(0, 300).flatMap((v) => {
        const r = (v ?? {}) as Record<string, unknown>
        const id = entero(r.id)
        const productoId = entero(r.productoId)
        const cantidad = entero(r.cantidad)
        if (!id || !productoId || !cantidad) return []
        return [
            {
                id,
                productoId,
                clienteNombre: texto(r.clienteNombre) ?? 'Alguien',
                clienteTelefono: texto(r.clienteTelefono),
                cantidad: Math.min(99, cantidad),
                precioUnitario: decimal(r.precioUnitario).toFixed(2),
                nombreProducto: texto(r.nombreProducto) ?? texto(r.nombre) ?? 'Producto',
                imagenUrl: texto(r.imagenUrl),
                ingredientesExcluidos: numeros(r.ingredientesExcluidos),
                ingredientesExcluidosNombres: textos(r.ingredientesExcluidosNombres),
                agregados: agregados(r.agregados),
                nota: texto(r.nota),
                varianteId: entero(r.varianteId),
                varianteNombre: texto(r.varianteNombre),
                varianteSecundariaId: entero(r.varianteSecundariaId),
                varianteSecundariaNombre: texto(r.varianteSecundariaNombre),
                variantesExtra: variantesExtra(r.variantesExtra, r.variantesExtraIds),
            },
        ]
    })
}

export function leerPersonas(bruto: unknown): PersonaGrupo[] {
    if (!Array.isArray(bruto)) return []
    return bruto.flatMap((v) => {
        const r = (v ?? {}) as Record<string, unknown>
        const id = texto(r.id)
        const nombre = texto(r.nombre)
        return id && nombre ? [{ id, nombre }] : []
    })
}

export function leerConfirmacion(bruto: unknown): ConfirmacionGrupo | null {
    const r = (bruto ?? null) as Record<string, unknown> | null
    if (!r || r.activa === false || !Array.isArray(r.confirmaciones)) return null
    return {
        iniciadaPor: texto(r.iniciadaPor) ?? '',
        iniciadaPorNombre: texto(r.iniciadaPorNombre) ?? 'Alguien',
        confirmaciones: r.confirmaciones.flatMap((c) => {
            const x = (c ?? {}) as Record<string, unknown>
            const clienteId = texto(x.clienteId)
            return clienteId ? [{ clienteId, nombre: texto(x.nombre) ?? 'Alguien', confirmado: x.confirmado === true }] : []
        }),
    }
}

/** Lee el pedido creado. `conDatos` deja nombre y dirección (sólo para quien completó el checkout). */
export function leerPedidoGrupo(bruto: unknown, conDatos: boolean): PedidoGrupo | null {
    const r = (bruto ?? null) as Record<string, unknown> | null
    const pedidoId = entero(r?.pedidoId)
    if (!r || !pedidoId) return null
    const items = Array.isArray(r.items) ? r.items : []
    return {
        pedidoId,
        tipoPedido: r.tipoPedido === 'takeaway' ? 'takeaway' : 'delivery',
        total: decimal(r.total),
        montoDescuento: decimal(r.montoDescuento),
        deliveryFee: decimal(r.deliveryFee),
        metodoPago: texto(r.metodoPago) ?? 'transferencia',
        aliasDinamico: texto(r.aliasDinamico),
        cvuDinamico: texto(r.cvuDinamico),
        transferenciaAliasDestino: texto(r.transferenciaAliasDestino),
        whatsappDestino: texto(r.whatsappDestino),
        zonaNombre: texto(r.zonaNombre),
        items: items.flatMap((v) => {
            const i = (v ?? {}) as Record<string, unknown>
            const cantidad = entero(i.cantidad)
            if (!cantidad) return []
            return [
                {
                    productoId: entero(i.productoId),
                    nombre: texto(i.nombreProducto) ?? texto(i.nombre) ?? 'Producto',
                    cantidad,
                    precio: decimal(i.precio),
                    clienteNombre: texto(i.clienteNombre) ?? 'Alguien',
                    agregados: agregados(i.agregados),
                    sin: textos(i.ingredientesExcluidosNombres),
                    nota: texto(i.nota),
                },
            ]
        }),
        ...(conDatos ? { nombreCliente: texto(r.nombreCliente) ?? undefined, direccion: texto(r.direccion) } : {}),
    }
}

/**
 * ¿El ítem es mío? Por celular cuando los dos lo tienen (últimos 8 dígitos: el mismo número escrito
 * con o sin 54/9); si no, por nombre normalizado, como el backend atribuye los ítems al cliente.
 */
export function esMio(item: Pick<ItemGrupo, 'clienteNombre' | 'clienteTelefono'>, yo: Participante): boolean {
    const suyo = soloDigitos(item.clienteTelefono)
    const mio = soloDigitos(yo.telefono)
    if (suyo.length >= 8 && mio.length >= 8) return suyo.slice(-8) === mio.slice(-8)
    return normalizarNombre(item.clienteNombre) === normalizarNombre(yo.nombre)
}

const ordenados = (lista: number[]) => [...new Set(lista)].sort((a, b) => a - b).join(',')

/** El ítem es la misma elección que la línea: se suma cantidad en vez de agregar otro. */
export function mismaEleccion(item: ItemGrupo, linea: Omit<LineaGuardada, 'key' | 'cantidad'>): boolean {
    return (
        item.productoId === linea.productoId &&
        (item.varianteId ?? undefined) === linea.varianteId &&
        (item.varianteSecundariaId ?? undefined) === linea.varianteSecundariaId &&
        ordenados((item.variantesExtra ?? []).map((v) => v.id)) === ordenados(linea.variantesExtraIds ?? []) &&
        ordenados(item.agregados.map((a) => a.id)) === ordenados(linea.agregados) &&
        ordenados(item.ingredientesExcluidos) === ordenados(linea.ingredientesExcluidos) &&
        (item.nota ?? '').trim() === (linea.nota ?? '').trim()
    )
}

/** `AGREGAR_ITEM`: el mismo payload que arma la tienda estándar (`useGrupoProductos`). */
export function payloadAgregar(
    producto: ProductoBase,
    linea: Omit<LineaGuardada, 'key' | 'cantidad'>,
    cantidad: number,
    yo: Participante
) {
    const variante = producto.variantes.find((v) => v.id === linea.varianteId)
    const secundaria = producto.variantesSecundarias.find((v) => v.id === linea.varianteSecundariaId)
    const extra = opcionesExtra(producto, linea.variantesExtraIds)
    const grupoDe = (id: number) => producto.gruposVariantesExtra.find((g) => g.opciones.some((o) => o.id === id))?.grupo ?? 0
    return {
        productoId: producto.id,
        clienteNombre: yo.nombre,
        clienteTelefono: yo.telefono || undefined,
        cantidad: Math.max(1, Math.min(99, Math.floor(cantidad))),
        precioUnitario: precioUnitario(producto, linea).toFixed(2),
        imagenUrl: producto.imagenUrl,
        ingredientesExcluidos: linea.ingredientesExcluidos,
        agregados: linea.agregados.flatMap((id) => {
            const agregado = producto.agregados.find((a) => a.id === id)
            return agregado ? [{ id: agregado.id, nombre: agregado.nombre, precio: agregado.precio.toFixed(2) }] : []
        }),
        varianteId: variante?.id,
        varianteNombre: variante?.nombre,
        varianteSecundariaId: secundaria?.id,
        varianteSecundariaNombre: secundaria?.nombre,
        ...(extra.length > 0
            ? {
                  variantesExtraIds: extra.map((o) => o.id),
                  variantesExtra: extra.map((o) => ({ grupo: grupoDe(o.id), id: o.id, nombre: o.nombre, precio: o.precio.toFixed(2) })),
              }
            : {}),
        nota: linea.nota?.trim() || undefined,
    }
}

/** Para volver a cargar un ítem propio en una sala que se vació (el servidor se reinició). */
export function payloadDesdeItem(item: ItemGrupo, yo: Participante) {
    return {
        productoId: item.productoId,
        clienteNombre: yo.nombre,
        clienteTelefono: yo.telefono || undefined,
        cantidad: item.cantidad,
        precioUnitario: item.precioUnitario,
        imagenUrl: item.imagenUrl,
        ingredientesExcluidos: item.ingredientesExcluidos,
        agregados: item.agregados,
        varianteId: item.varianteId ?? undefined,
        varianteNombre: item.varianteNombre ?? undefined,
        varianteSecundariaId: item.varianteSecundariaId ?? undefined,
        varianteSecundariaNombre: item.varianteSecundariaNombre ?? undefined,
        ...(item.variantesExtra?.length
            ? { variantesExtraIds: item.variantesExtra.map((v) => v.id), variantesExtra: item.variantesExtra }
            : {}),
        nota: item.nota ?? undefined,
    }
}

/** Variantes, extras, "Sin …" y la nota, como `describirLinea`. */
export function opcionesDeItem(item: ItemGrupo): string[] {
    return [
        ...(item.varianteNombre ? [item.varianteNombre] : []),
        ...(item.varianteSecundariaNombre ? [item.varianteSecundariaNombre] : []),
        ...(item.variantesExtra ?? []).flatMap((v) => (v.nombre ? [v.nombre] : [])),
        ...item.agregados.map((a) => `+ ${a.nombre}`),
        ...item.ingredientesExcluidosNombres.map((n) => `Sin ${n}`),
        ...(item.nota ? [`“${item.nota}”`] : []),
    ]
}

/** El nombre del producto sin las variantes que el servidor le pega (`Burger - Doble`). */
function nombreBase(item: ItemGrupo): string {
    const variantes = [item.varianteNombre, item.varianteSecundariaNombre, ...(item.variantesExtra ?? []).map((v) => v.nombre)]
        .filter(Boolean)
        .join(' · ')
    return variantes && item.nombreProducto.endsWith(` - ${variantes}`)
        ? item.nombreProducto.slice(0, -(variantes.length + 3))
        : item.nombreProducto
}

export const claveItemGrupo = (id: number) => `grupo-${id}`
export const idDeClaveGrupo = (key: string): number | null => entero(key.match(/^grupo-(\d+)$/)?.[1])

/**
 * Los ítems de la sala como líneas del carrito del sitio. Con la carta cargada, el nombre, la foto
 * y las opciones salen del catálogo (como el carrito individual); el precio, de la sala.
 */
export function lineasDeGrupo(items: ItemGrupo[], productos: ProductoBase[] | null): LineaCarrito[] {
    const porId = new Map((productos ?? []).map((p) => [p.id, p]))
    return items.map((item) => {
        const producto = porId.get(item.productoId)
        const unitario = decimal(item.precioUnitario)
        const linea = {
            productoId: item.productoId,
            ...(item.varianteId ? { varianteId: item.varianteId } : {}),
            ...(item.varianteSecundariaId ? { varianteSecundariaId: item.varianteSecundariaId } : {}),
            ...(item.variantesExtra?.length ? { variantesExtraIds: item.variantesExtra.map((v) => v.id) } : {}),
            agregados: item.agregados.map((a) => a.id),
            ingredientesExcluidos: item.ingredientesExcluidos,
            ...(item.nota ? { nota: item.nota } : {}),
        }
        return {
            key: claveItemGrupo(item.id),
            productoId: item.productoId,
            nombre: producto?.nombre ?? nombreBase(item),
            imagenUrl: producto?.imagenUrl ?? item.imagenUrl,
            cantidad: item.cantidad,
            opciones: producto ? describirLinea(producto, linea) : opcionesDeItem(item),
            precioUnitario: unitario,
            subtotal: unitario * item.cantidad,
            subtotalFormatted: formatoPesos(unitario * item.cantidad),
            // Sin la carta todavía no se marca como agotado.
            disponible: productos ? producto?.disponible === true && !producto.soloCanjePuntos : true,
            canje: false,
            puntos: 0,
        }
    })
}

export function totalGrupo(items: ItemGrupo[]): number {
    return Math.round(items.reduce((suma, i) => suma + decimal(i.precioUnitario) * i.cantidad, 0) * 100) / 100
}

export function cantidadGrupo(items: ItemGrupo[]): number {
    return items.reduce((suma, i) => suma + i.cantidad, 0)
}

/** Los ítems agrupados por persona, primero los míos. */
export function itemsPorPersona(items: ItemGrupo[], yo: Participante): { nombre: string; mio: boolean; items: ItemGrupo[]; total: number }[] {
    const grupos = new Map<string, { nombre: string; mio: boolean; items: ItemGrupo[]; total: number }>()
    for (const item of items) {
        const mio = esMio(item, yo)
        const clave = mio ? '__yo' : normalizarNombre(item.clienteNombre)
        const grupo = grupos.get(clave) ?? { nombre: mio ? yo.nombre : item.clienteNombre, mio, items: [], total: 0 }
        grupo.items.push(item)
        grupo.total += decimal(item.precioUnitario) * item.cantidad
        grupos.set(clave, grupo)
    }
    return [...grupos.values()].sort((a, b) => Number(b.mio) - Number(a.mio))
}

/** El link para sumarse, en la misma página: `https://<sitio>/<ruta>?grupo=<token>`. */
export function linkDelGrupo(origen: string, ruta: string, token: string): string {
    return `${origen}${ruta || '/'}?grupo=${encodeURIComponent(token)}`
}

export const TOKEN_GRUPO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
