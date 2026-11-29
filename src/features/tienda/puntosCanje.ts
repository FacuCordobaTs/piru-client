/**
 * Costo de canje por variante. Repite las reglas de `backend/src/lib/puntos-variantes.ts`
 * (el backend es quien cobra): si cambian, cambian las dos.
 *
 * Cada variante primaria puede tener su propio costo en puntos:
 * - `null`/sin dato: cuesta lo mismo que el producto;
 * - `0`: esa variante no se canjea;
 * - `> 0`: su costo propio.
 * Las variantes secundarias no cambian el costo.
 */

type ConPuntos = { puntosNecesarios?: number | string | null }
type ProductoConVariantes = ConPuntos & { variantes?: ConPuntos[] | null }

function entero(valor: number | string | null | undefined): number | null {
    if (valor === null || valor === undefined || valor === '') return null
    const n = Number(valor)
    return Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : null
}

/** Puntos que cuesta una unidad del producto canjeada con esa variante (0 = no se canjea). */
export function puntosCanje(producto: ConPuntos | null | undefined, variante?: ConPuntos | null): number {
    const base = entero(producto?.puntosNecesarios) ?? 0
    if (!variante) return base
    return entero(variante.puntosNecesarios) ?? base
}

/** Variantes primarias que se pueden canjear. */
export function variantesCanjeables<V extends ConPuntos>(producto: ConPuntos | null | undefined, variantes: V[] | null | undefined): V[] {
    return (variantes ?? []).filter((v) => puntosCanje(producto, v) > 0)
}

/** Costos de canje posibles del producto, de menor a mayor y sin repetir. */
export function costosCanje(producto: ProductoConVariantes | null | undefined): number[] {
    const variantes = producto?.variantes ?? []
    const costos = variantes.length > 0
        ? variantesCanjeables(producto, variantes).map((v) => puntosCanje(producto, v))
        : [puntosCanje(producto)].filter((n) => n > 0)
    return [...new Set(costos)].sort((a, b) => a - b)
}

/** Si el producto se ofrece en Canjes: con variantes basta una canjeable. */
export function esCanjeable(producto: ProductoConVariantes | null | undefined): boolean {
    return costosCanje(producto).length > 0
}

/** "300 pts" o "desde 300 pts" cuando el costo depende de la variante. */
export function etiquetaPuntosCanje(producto: ProductoConVariantes | null | undefined, sufijo = 'pts'): string {
    const costos = costosCanje(producto)
    if (costos.length === 0) return ''
    const minimo = costos[0].toLocaleString('es-AR')
    return costos.length > 1 ? `desde ${minimo} ${sufijo}` : `${minimo} ${sufijo}`
}
