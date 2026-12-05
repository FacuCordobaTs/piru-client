/**
 * Contrato público de `@piru/tienda`, el SDK de los sitios de Páginas (docs/PAGINAS_PROPIAS.md, §6).
 *
 * Este archivo es la fuente de los tipos que ven el editor (Monaco) y la Guía para Claude:
 * `scripts/build-runtime.ts` lo convierte en `piru-tienda.d.ts` (declara cada export de `ApiTienda`).
 * Por eso no importa nada salvo tipos de React. `index.ts` se verifica contra `ApiTienda` con
 * `satisfies`: si cambia una firma, cambia acá.
 */
import type { ReactElement } from 'react'

export type EstadoCarga = 'cargando' | 'listo' | 'error'

/** Escenarios de la vista previa del editor. En producción siempre es `null`. */
export type Escenario =
    | 'cargando'
    | 'error'
    | 'abierto'
    | 'cerrado'
    | 'cerrado-programados'
    | 'pausado'
    | 'sin-productos'
    | 'sin-categorias'
    | 'producto-agotado'
    | 'solo-canje'
    | 'con-puntos'
    | 'con-campana'
    | 'carrito-vacio'
    | 'carrito-con-items'

export interface Sitio {
    slug: string
    username: string
    restauranteId: number
    /** `true` dentro del editor: el checkout no navega y el tracking está apagado. */
    isPreview: boolean
    escenario: Escenario | null
}

/** Un turno de atención. `diaSemana`: 0 = domingo. Horas `HH:MM:SS`. */
export interface Turno {
    diaSemana: number
    horaApertura: string
    horaCierre: string
}

export interface Franja {
    id: number
    nombre: string
    horaInicio: string
    horaFin: string
}

export interface Sucursal {
    id: number
    nombre: string
    direccion: string | null
    direccionLat?: number | null
    direccionLng?: number | null
    direccionCiudad?: string | null
}

export interface MetodoPago {
    id: string
    label: string
}

export interface ReglasPuntos {
    /** Pesos gastados por cada punto que se suma. */
    pesosPorPunto: number | null
    permiteCanjeEnvioGratis: boolean
    permiteCanjeDescuento: boolean
    /** Puntos que cuesta el envío gratis. */
    puntosEnvioGratis?: number
    /** Puntos que cuesta el descuento. */
    descuentoPuntosCosto?: number
    /** Monto mínimo del carrito para canjear el descuento. */
    descuentoMontoMinimo?: number
    /** `fijo` = pesos; `porcentaje` = % del subtotal. */
    descuentoTipo?: 'fijo' | 'porcentaje'
    descuentoValor?: number
    /** Tope en pesos del descuento porcentual (0 = sin tope). */
    descuentoTope?: number
}

export interface Local {
    id: number
    username: string
    nombre: string
    /** Logo para fondos oscuros (o el único que haya). */
    logo: string | null
    /** Logo para fondos claros (o el único que haya). */
    logoClaro: string | null
    colores: { primario: string | null; secundario: string | null }
    direccion: string | null
    telefono: string | null
    instagram: string | null
    whatsapp: string | null
    abierto: boolean
    /** "hoy a las 19:30", "Vie 20:00"… o `null`. */
    proximaApertura: string | null
    /** La tienda está pausada por la suscripción: se ve, pero no toma pedidos. */
    pausado: boolean
    deliveryEnabled: boolean
    takeawayEnabled: boolean
    /** Costo de envío base ("envío desde"); el final se calcula en el checkout. */
    deliveryFee: number | null
    metodosPago: MetodoPago[]
    sistemaPuntos: boolean
    configuracionPuntos: ReglasPuntos | null
    horarios: Turno[]
    sucursales: Sucursal[]
    franjas: Franja[]
    permiteProgramados: boolean
    soloProgramados: boolean
}

export type EstadoLocal =
    | { estado: 'cargando'; local: null }
    | { estado: 'error'; local: null }
    | { estado: 'listo'; local: Local }

export interface Opcion {
    id: number
    nombre: string
    /** Variantes: precio de la variante. Extras: lo que suma. */
    precio: number
    /**
     * Sólo variantes primarias: lo que cuesta canjear el producto con esta variante, si tiene
     * costo propio (`null` = el `puntosNecesarios` del producto; `0` = esta variante no se canjea).
     */
    puntosNecesarios?: number | null
}

export interface Ingrediente {
    id: number
    nombre: string
}

/** Grupo de variantes del 3º en adelante: se elige una opción obligatoria y su precio se suma al base. */
export interface GrupoVariantesExtra {
    /** Número de grupo (3, 4…). */
    grupo: number
    titulo: string
    opciones: Opcion[]
}

export interface OpcionesProducto {
    variantes: Opcion[]
    tituloVariantes: string
    variantesSecundarias: Opcion[]
    tituloVariantesSecundarias: string
    agregadosPrimarios: Opcion[]
    tituloAgregadosPrimarios: string
    agregadosSecundarios: Opcion[]
    tituloAgregadosSecundarios: string
    ingredientes: Ingrediente[]
    permiteNota: boolean
    tituloNota: string
}

/**
 * - `requires-options`: faltan variantes obligatorias.
 * - `unavailable`: el producto o la opción no existen, no están disponibles o no se canjean.
 * - `identificar`: es un canje y el cliente todavía no dijo su celular. El runtime abre la hoja de
 *   "Mis puntos" y, al identificarse, suma el canje solo si le alcanzan los puntos.
 * - `sin-puntos`: es un canje y no le alcanzan los puntos (el runtime avisa cuántos faltan).
 */
export type ResultadoAgregar =
    | { ok: true }
    | { ok: false; reason: 'requires-options' | 'unavailable' | 'identificar' | 'sin-puntos' }

export interface Producto {
    id: number
    nombre: string
    descripcion: string | null
    imagenUrl: string | null
    imagenesExtra: string[]
    /** Portada + galería, sin repetidas. */
    fotos: string[]
    /** Precio de lista (sin descuento). */
    precio: number
    /** Precio con el descuento vigente del producto. */
    precioFinal: number
    /** Porcentaje 0–100. */
    descuento: number
    categoriaId: number | null
    categoria: string | null
    disponible: boolean
    soloCanjePuntos: boolean
    variantes: Opcion[]
    variantesSecundarias: Opcion[]
    /**
     * Más grupos de variantes (3º en adelante), en orden. Cada uno se comporta como
     * `variantesSecundarias`: una opción obligatoria por grupo, precio adicional. `[]` si no hay.
     */
    gruposVariantesExtra: GrupoVariantesExtra[]
    agregados: Opcion[]
    agregadosPrimarios: Opcion[]
    agregadosSecundarios: Opcion[]
    ingredientes: Ingrediente[]
    permiteNota: boolean
    tituloNota: string
    puntosNecesarios: number | null
    puntosGanados: number | null
    /** Tiene variantes que hay que elegir: `agregar()` devuelve `requires-options`. */
    requiereOpciones: boolean
    /** Tiene algo para personalizar (variantes, extras, ingredientes o nota). */
    tieneOpciones: boolean
    opciones: OpcionesProducto
    /** Abre la hoja de opciones de Piru (variantes, extras, ingredientes, nota y cantidad). */
    abrir(): void
    /** Agrega sin opciones. Con variantes obligatorias no agrega y devuelve `requires-options`. */
    agregar(cantidad?: number): ResultadoAgregar
    /** El club está activo y el producto (o alguna de sus variantes) se canjea con puntos. */
    canjeable: boolean
    /**
     * Puntos que cuesta canjear una unidad: con `varianteId`, los de esa variante; sin ella, el más
     * barato. `0` = no se canjea. Mismas reglas que el backend.
     */
    puntosCanje(varianteId?: number): number
    /** Abre la hoja de Piru en modo canje: elige la variante y se suma pagando con puntos. */
    canjear(): void
}

export interface Seccion {
    id: string
    nombre: string
    productos: Producto[]
}

export interface Carta {
    /** Categorías en el orden del local; dentro de cada una, primero los productos con foto. */
    secciones: Seccion[]
    /** Todos los productos de venta, en el orden de `secciones`. */
    productos: Producto[]
    /** Productos que sólo se canjean por puntos (`producto.canjear()` los suma al pedido). */
    canjes: Producto[]
    /** El producto destacado elegido por el local en Ajustes → Tienda, o `null`. */
    destacado: Producto | null
}

/** La personalización de Ajustes → Tienda, normalizada. Todo es opcional. */
export interface Contenido {
    plantilla: 'elegante' | 'moderna' | 'artesanal'
    frase: string | null
    bajada: string | null
    portadaUrl: string | null
    galeria: string[]
    cinta: string[]
    historia: { titulo: string | null; texto: string } | null
    instagram: string | null
    whatsapp: string | null
    colores: { fondo: string | null; texto: string | null; acento: string | null; superficie: string | null }
    fuentes: { titulos: string | null; cuerpo: string | null }
}

export interface Horarios {
    abierto: boolean
    proximaApertura: string | null
    /** "Abierto · hasta las 23:45", "Cerrado · abrimos hoy a las 19:45"… */
    texto: string
    turnos: Turno[]
    franjas: Franja[]
    permiteProgramados: boolean
    soloProgramados: boolean
}

export interface ItemCarrito {
    productoId: number
    cantidad?: number
    varianteId?: number
    varianteSecundariaId?: number
    /** Una opción por cada grupo de `producto.gruposVariantesExtra`, en cualquier orden. */
    variantesExtraIds?: number[]
    agregados?: number[]
    ingredientesExcluidos?: number[]
    nota?: string
    /**
     * Se paga con puntos en vez de pesos. Cuesta lo de `producto.puntosCanje(varianteId)`, sin
     * extras pagos. Necesita que el cliente se identifique (`usePuntos().identificar()`) y que le
     * alcancen los puntos; el backend lo vuelve a validar al crear el pedido.
     */
    canje?: boolean
}

export interface LineaCarrito {
    key: string
    productoId: number
    nombre: string
    imagenUrl: string | null
    cantidad: number
    /** Variantes, extras, "Sin …" y la nota, como texto. */
    opciones: string[]
    precioUnitario: number
    subtotal: number
    subtotalFormatted: string
    disponible: boolean
    /** La línea se paga con puntos: `precioUnitario` y `subtotal` son 0. */
    canje: boolean
    /** Puntos que usa la línea entera (cantidad incluida). 0 si no es canje. */
    puntos: number
}

export type MotivoBloqueo = null | 'empty' | 'closed' | 'paused' | 'unavailable'

export interface CarritoApi {
    add(item: ItemCarrito): ResultadoAgregar
    /** Sin `key` saca todas las líneas del producto. */
    remove(productoId: number, key?: string): void
    set(key: string, cantidad: number): void
    quantity(productoId: number): number
    clear(): void
    lines: LineaCarrito[]
    count: number
    /** Subtotal de los ítems, decimal como string. El envío, los cupones y los puntos van en el checkout. */
    total: string
    /** Puntos que usan los canjes del pedido. */
    puntos: number
    totalFormatted: string
    canCheckout: boolean
    blockReason: MotivoBloqueo
    submitting: boolean
    error: string | null
    /**
     * Activa el checkout de Piru incluido en la página (`<PiruCheckout />`). Sin él, navega a la
     * tienda estándar. En un pedido en grupo abre el pedido de todos.
     */
    checkout(): Promise<void>
}

export interface Campana {
    slug: string
    nombre: string
    descuentoPorcentaje: number
    /** Si la campaña apunta a un producto. */
    productoId: number | null
}

export interface EstadoCampana {
    campana: Campana
    producto: Producto | null
}

export interface Puntos {
    habilitado: boolean
    reglas: ReglasPuntos | null
    /**
     * Puntos del cliente identificado, o `null` si todavía no dijo su celular. El celular nunca
     * llega al sitio: lo pide y lo guarda el runtime.
     */
    saldo: number | null
    /** `saldo` menos lo que ya usan los canjes del pedido (`null` sin identificar). */
    disponibles: number | null
    /** Puntos que usan los canjes del pedido. */
    enPedido: number
    /** Se está consultando el saldo. */
    consultando: boolean
    /** Abre la hoja "Mis puntos" de Piru: el cliente pone su celular y ve su saldo. */
    identificar(): void
    /** Olvida el celular guardado en este dispositivo y saca los canjes del pedido. */
    olvidar(): void
}

export interface Links {
    tiendaEstandar: string
    whatsapp: string | null
    instagram: string | null
}

export interface NavegacionCarta {
    /** Índice de la sección visible. */
    activa: number
    /** Asignar `ref={(el) => (seccionesRef.current[i] = el)}` a cada sección. */
    seccionesRef: { current: (HTMLElement | null)[] }
    id(indice: number): string
    ir(indice: number): void
}

/**
 * Cómo se presenta el checkout incluido en la página. El diseño elige la forma; la lógica, los
 * datos del comprador y el cobro quedan dentro del runtime.
 *
 * - `pasos`: hoja inferior con un paso por pantalla (datos, entrega, pago).
 * - `hoja`: hoja inferior con todo el formulario junto.
 * - `pagina`: pantalla completa con todo el formulario junto, sin pasos.
 */
export type CheckoutVariante = 'pasos' | 'hoja' | 'pagina'

/** Lo único que el diseño puede cambiar del checkout: su piel. */
export interface CheckoutEstilo {
    /** Color de botones, foco y selección. Por defecto, el acento de la tienda. */
    acento?: string
    /** Color del texto. */
    texto?: string
    /** Fondo de la hoja o de la página. */
    superficie?: string
    /** Color de las líneas y bordes. */
    linea?: string
    /** Radio de tarjetas y botones, en px (0 a 32). */
    radio?: number
    /** Familia tipográfica; por defecto, la del sitio. */
    fuente?: string
    /** Texto del botón que crea el pedido. */
    textoConfirmar?: string
}

export interface Checkout {
    /** `true` mientras el checkout está abierto. */
    abierto: boolean
    /** Abre el checkout con el carrito actual. */
    abrir(): void
    /** Lo cierra sin borrar el carrito. */
    cerrar(): void
}

/**
 * El pedido en grupo ("pedir entre varios"), en la misma página: se crea un link a esta misma URL
 * (`?grupo=…`) para compartir y cada persona elige lo suyo con el diseño del sitio. Mientras dura,
 * `useCarrito()` es la parte de cada persona y "Pedir" (`carrito.checkout()`) abre el pedido de
 * todos; quien finaliza completa el checkout de la página y el resto confirma su parte. Lo arma
 * Piru (runtime): la página sólo ofrece el botón.
 */
export interface PedidoGrupal {
    /** La tienda cargó y no está pausada: se puede armar un pedido en grupo. */
    disponible: boolean
    /** Esta pestaña está en un pedido en grupo: el carrito es la parte de esta persona. */
    activo: boolean
    /** Personas conectadas al grupo (0 si no hay uno en curso). */
    personas: number
    /**
     * Crea el pedido en grupo en esta página (o abre el que está en curso). En la vista previa del
     * editor y en la demo avisa en vez de crearlo.
     */
    abrir(): void
}

export interface PiruCheckoutProps {
    variante?: CheckoutVariante
    estilo?: CheckoutEstilo
}

export interface ApiTienda {
    useSitio(): Sitio
    useLocal(): EstadoLocal
    useCarta(): Carta
    useContenido(): Contenido
    useHorarios(): Horarios
    useCarrito(): CarritoApi
    useCampana(): EstadoCampana | null
    usePuntos(): Puntos
    useLinks(): Links
    useNavegacionCarta(cantidad: number): NavegacionCarta
    /** Abre y cierra el checkout que vive en la página (`<PiruCheckout />`). */
    useCheckout(): Checkout
    /** Pedir entre varios: arma el pedido en grupo de Piru en esta misma página. */
    usePedidoGrupal(): PedidoGrupal
    /** $2.000 o $2.000,50. */
    formatPesos(valor: number | string): string
    /** "19:30" a partir de "19:30:00". */
    formatHora(hora: string): string
    /** "12:00 – 15:00 · 20:00 – 00:00" para un día (0 = domingo). */
    turnosDelDia(turnos: Turno[], dia: number): string
    textoEstado(turnos: Turno[], estado: { abierto: boolean; proximaApertura: string | null }): string
    DIAS: string[]
    /** Días en orden de lunes a domingo (índices de `DIAS`). */
    SEMANA: number[]
    fotosDeProducto(producto: { imagenUrl?: string | null; imagenesExtra?: string[] | null }): string[]
    logoPara(local: Local, sobreOscuro: boolean): string | null
    precioProducto(producto: { precio: number | string; descuento?: number | null }): { original: number; descuento: number; final: number }
    ordenVisual<T extends { imagenUrl?: string | null; imagenesExtra?: string[] | null }>(productos: T[]): { conFoto: T[]; sinFoto: T[] }
    /** Bloque de canjes de puntos de Piru (opcional). No muestra nada si el local no tiene canjes. */
    PiruCanjes(props: { titulo?: string }): ReactElement | null
    /**
     * El checkout de Piru, incluido una sola vez en la página. `carrito.checkout()` (o
     * `useCheckout().abrir()`) lo activa; el sitio no recibe ni puede leer los datos que se
     * cargan adentro. Se le pasan sólo propiedades de diseño.
     */
    PiruCheckout(props: PiruCheckoutProps): ReactElement | null
}
