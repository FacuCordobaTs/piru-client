/**
 * Cuentas puras del checkout de Páginas: el pedido que se manda al backend y los totales que se
 * muestran. No usan React ni el navegador, para poder probarlas y para que el checkout del runtime
 * no dependa de la tienda estándar. El backend vuelve a calcular todo al crear el pedido.
 */
import type { ConfiguracionPuntosCheckout, LineaGuardada, ProductoBase } from './datos'

export type AgregadoPedido = { id: number; nombre: string; precio: string }

export type ItemPedido = {
    productoId: number
    cantidad: number
    varianteId?: number
    varianteSecundariaId?: number
    /** Una opción por grupo extra (3, 4…). */
    variantesExtraIds?: number[]
    agregados: AgregadoPedido[]
    ingredientesExcluidos: number[]
    nota?: string
    /** Se paga con puntos: el backend lo cobra $0 y descuenta el costo de canje de esa variante. */
    esCanjePuntos: boolean
}

/** Traduce el carrito del sitio (IDs y cantidades) al alta pública, con los extras del catálogo. */
export function itemsParaPedido(lineas: LineaGuardada[], productos: ProductoBase[]): ItemPedido[] {
    const porId = new Map(productos.map((p) => [p.id, p]))
    return lineas.map((linea) => {
        const producto = porId.get(linea.productoId)
        const esCanjePuntos = linea.canje === true || producto?.soloCanjePuntos === true
        // Un canje no lleva extras pagos: el backend los regalaría.
        const agregados = (esCanjePuntos ? [] : linea.agregados).flatMap((id) => {
            const agregado = producto?.agregados.find((a) => a.id === id)
            return agregado ? [{ id: agregado.id, nombre: agregado.nombre, precio: String(agregado.precio) }] : []
        })
        return {
            productoId: linea.productoId,
            cantidad: Math.max(1, Math.min(99, Math.floor(linea.cantidad))),
            ...(linea.varianteId !== undefined ? { varianteId: linea.varianteId } : {}),
            ...(linea.varianteSecundariaId !== undefined ? { varianteSecundariaId: linea.varianteSecundariaId } : {}),
            ...(linea.variantesExtraIds?.length ? { variantesExtraIds: [...linea.variantesExtraIds] } : {}),
            agregados,
            ingredientesExcluidos: linea.ingredientesExcluidos,
            ...(linea.nota ? { nota: linea.nota } : {}),
            esCanjePuntos,
        }
    })
}

/**
 * Qué puede canjear el cliente con su saldo: primero los productos del pedido (ya elegidos), después
 * el descuento y el envío gratis con lo que sobre. `faltan` > 0 bloquea la confirmación.
 */
export function puntosDelPedido(saldo: number | null, enProductos: number) {
    const total = Math.max(0, saldo ?? 0)
    const libres = Math.max(0, total - enProductos)
    const faltan = enProductos > 0 ? Math.max(0, enProductos - total) : 0
    return { libres, faltan }
}

/** Descuento por puntos, con la misma regla del backend: sobre los ítems y con tope opcional. */
export function descuentoPuntosCheckout(config: ConfiguracionPuntosCheckout | null, itemsTotal: number): number {
    if (!config?.permiteCanjeDescuento || itemsTotal < config.descuentoMontoMinimo) return 0
    const bruto =
        config.descuentoTipo === 'porcentaje'
            ? itemsTotal * (config.descuentoValor / 100)
            : config.descuentoValor
    const conTope = config.descuentoTope > 0 ? Math.min(bruto, config.descuentoTope) : bruto
    return Math.round(Math.min(Math.max(0, conTope), itemsTotal) * 100) / 100
}

export type TotalesCheckout = {
    subtotal: number
    envio: number
    descuentoPuntos: number
    descuento: number
    total: number
}

/** Ordena los descuentos como el backend: puntos sobre los ítems, envío y cupón al final. */
export function calcularTotalesCheckout({
    itemsTotal,
    deliveryFee,
    canjeEnvio,
    descuentoPuntos,
    descuento,
}: {
    itemsTotal: number
    deliveryFee: number
    canjeEnvio: boolean
    descuentoPuntos: number
    descuento: number
}): TotalesCheckout {
    const subtotal = Math.max(0, itemsTotal)
    const envio = canjeEnvio ? 0 : Math.max(0, deliveryFee)
    const puntos = Math.min(subtotal, Math.max(0, descuentoPuntos))
    const cupon = Math.max(0, descuento)
    const total = Math.max(0, subtotal - puntos + envio - cupon)
    return {
        subtotal: redondear(subtotal),
        envio: redondear(envio),
        descuentoPuntos: redondear(puntos),
        descuento: redondear(cupon),
        total: redondear(total),
    }
}

const redondear = (valor: number) => Math.round(valor * 100) / 100
