import { useState, useEffect, useCallback } from 'react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { toast } from 'sonner'
import { MapPin, Store, Truck, AlertTriangle, Loader2, Pencil, X, Tag, Home, Building2, Clock, CreditCard, Wallet, Banknote, ChevronLeft, Check, Zap, MessageCircle, UserRound, Sparkles } from 'lucide-react'
import { AddressAutocomplete } from '@/components/AddressAutocomplete'
import { AddressMapPreview } from '@/components/AddressMapPreview'
import type { CheckoutDeliveryData, CheckoutEditSemaphore } from '@/features/tienda/checkout'
import type { contextoParaPedidoMarketing } from '@/lib/tracking'
import type { CheckoutDemo } from '@/lib/demo'
import { ENVIO_A_COORDINAR, ENVIO_A_COORDINAR_AYUDA, ENVIO_A_COORDINAR_VALOR, ENVIO_SE_PAGA_AL_CADETE, textoEnvioSinCargo } from '@/lib/envio'

type MetodoPublico = { id: string; label: string; automatico: boolean }
type FranjaHorario = { id: number; nombre: string; horaInicio: string; horaFin: string }

type PasoCheckout = 'tipo' | 'datos' | 'ubicacion' | 'domicilio' | 'extras'

type DireccionGuardada = {
  direccion: string
  lat: number | null
  lng: number | null
  usadaEn: number
}

const MAX_DIRECCIONES_GUARDADAS = 6

/** $12.500 / $12.500,50: sin decimales cuando el monto es entero. */
const pesos = (valor: number | string) => {
  const n = Number(valor)
  if (!Number.isFinite(n)) return '$0'
  const decimales = Math.round(n * 100) % 100 !== 0 ? 2 : 0
  return `$${n.toLocaleString('es-AR', { minimumFractionDigits: decimales, maximumFractionDigits: decimales })}`
}

const normalizarTelefonoDireccion = (telefono?: string | null) => (telefono || '').replace(/\D/g, '')
const normalizarDireccion = (direccion?: string | null) => (direccion || '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/\s+/g, ' ')
  .trim()
  .toLowerCase()

const storageKeyDirecciones = (restauranteId: number, telefono?: string | null) =>
  `cliente_direcciones_v1_${restauranteId}_${normalizarTelefonoDireccion(telefono)}`

// El checkout guarda los datos del RECEPTOR del pedido, que en una sala grupal
// puede ser otro comensal. Se comparan los nombres con el mismo criterio que
// usa el backend al atribuir cada ítem a su participante.
const esMismoComensal = (a?: string | null, b?: string | null) =>
  normalizarDireccion(a) === normalizarDireccion(b)

// Los cupones que emite el SISTEMA por destinatario —`VOLVE*` de un toque del Motor de Recompra,
// `CRECE-*` de una micro-campaña, `GROWTH-*` de un Smart Link— no son códigos que el local haya
// cargado a mano, y el backend ya los exime del toggle al validarlos Y al cobrarlos. El auto-aplicado
// tiene que eximirlos igual: si no, la tienda muestra el beneficio y el checkout no lo aplica.
const esCuponDelSistema = (codigo: string) =>
  codigo.startsWith('VOLVE') || codigo.startsWith('CRECE-') || codigo.startsWith('GROWTH-')

export const leerDireccionesCliente = (restauranteId: number, telefono?: string | null): DireccionGuardada[] => {
  if (!restauranteId || normalizarTelefonoDireccion(telefono).length < 8) return []
  try {
    const guardadas = JSON.parse(localStorage.getItem(storageKeyDirecciones(restauranteId, telefono)) || '[]')
    if (!Array.isArray(guardadas)) return []
    return guardadas
      .filter((item): item is DireccionGuardada => !!item && typeof item.direccion === 'string' && !!item.direccion.trim())
      .slice(0, MAX_DIRECCIONES_GUARDADAS)
  } catch {
    return []
  }
}

const guardarDireccionesCliente = (
  restauranteId: number,
  telefono?: string | null,
  nuevas: DireccionGuardada[] = [],
): DireccionGuardada[] => {
  if (!restauranteId || normalizarTelefonoDireccion(telefono).length < 8) return []

  const combinadas = new Map<string, DireccionGuardada>()
  for (const item of [...leerDireccionesCliente(restauranteId, telefono), ...nuevas]) {
    const direccion = (item.direccion || '').trim()
    const clave = normalizarDireccion(direccion)
    if (!clave) continue
    const anterior = combinadas.get(clave)
    const candidata = {
      direccion,
      lat: Number.isFinite(item.lat) ? item.lat : null,
      lng: Number.isFinite(item.lng) ? item.lng : null,
      usadaEn: Number.isFinite(item.usadaEn) ? item.usadaEn : Date.now(),
    }
    combinadas.set(clave, anterior ? {
      direccion: candidata.usadaEn >= anterior.usadaEn ? candidata.direccion : anterior.direccion,
      lat: candidata.lat ?? anterior.lat,
      lng: candidata.lng ?? anterior.lng,
      usadaEn: Math.max(anterior.usadaEn, candidata.usadaEn),
    } : candidata)
  }

  const resultado = [...combinadas.values()]
    .sort((a, b) => b.usadaEn - a.usadaEn)
    .slice(0, MAX_DIRECCIONES_GUARDADAS)
  try {
    localStorage.setItem(storageKeyDirecciones(restauranteId, telefono), JSON.stringify(resultado))
  } catch { /* localStorage puede estar bloqueado */ }
  return resultado
}

export const guardarDireccionCliente = (
  restauranteId: number,
  telefono?: string | null,
  direccion?: string | null,
  lat: number | null = null,
  lng: number | null = null,
) => guardarDireccionesCliente(restauranteId, telefono, [{ direccion: direccion || '', lat, lng, usadaEn: Date.now() }])

export const sincronizarDireccionesCliente = async (restauranteId: number, telefono?: string | null) => {
  const telefonoNormalizado = normalizarTelefonoDireccion(telefono)
  if (!restauranteId || telefonoNormalizado.length < 8) return leerDireccionesCliente(restauranteId, telefono)

  const url = import.meta.env.VITE_API_URL || 'http://localhost:3000/api'
  const response = await fetch(`${url}/public/restaurante/${restauranteId}/mis-pedidos/${encodeURIComponent(telefonoNormalizado)}`)
  if (!response.ok) return leerDireccionesCliente(restauranteId, telefonoNormalizado)
  const result = await response.json()
  const pedidos = Array.isArray(result.data) ? result.data : []
  return guardarDireccionesCliente(restauranteId, telefonoNormalizado, pedidos.flatMap((pedido: any) => {
    if (pedido?.tipo !== 'delivery' || typeof pedido.direccion !== 'string' || !pedido.direccion.trim()) return []
    const lat = pedido.latitud == null || pedido.latitud === '' ? null : Number(pedido.latitud)
    const lng = pedido.longitud == null || pedido.longitud === '' ? null : Number(pedido.longitud)
    const usadaEn = new Date(pedido.createdAt || 0).getTime()
    return [{
      direccion: pedido.direccion,
      lat: lat !== null && Number.isFinite(lat) ? lat : null,
      lng: lng !== null && Number.isFinite(lng) ? lng : null,
      usadaEn: Number.isFinite(usadaEn) ? usadaEn : 0,
    }]
  }))
}

const normalizarNombrePersonalizacion = (nombre?: string | null) => (nombre || '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .replace(/\s+/g, ' ')
  .trim()

/** Compatibilidad con Alfajor: estos agregados representan el tamaño de la
 * hamburguesa y en el resumen deben verse como variantes. */
export const etiquetaVarianteMedallon = (nombre?: string | null): 'Doble' | 'Triple' | null => {
  const normalizado = normalizarNombrePersonalizacion(nombre)
  if (normalizado === 'doble medallon') return 'Doble'
  if (normalizado === 'triple medallon') return 'Triple'
  return null
}

interface CheckoutDeliveryGrupalProps {
  restauranteId: number
  restauranteUsername?: string | null
  itemsTotal: string
  totalItems: number
  onConfirmarClick: () => void
  sendMessage: (msg: any) => void
  clienteId: string
  clienteNombre: string
  checkoutData: CheckoutDeliveryData | null
  editSemaphore: CheckoutEditSemaphore | null
  restauranteDireccion?: string
  /** Ubicación del local: sesga las sugerencias de dirección cuando no hay sucursales cargadas. */
  restauranteUbicacion?: { lat: number; lng: number } | null
  /** Preferencia pública del restaurante; evita mostrar Maps mientras carga el detalle del checkout. */
  direccionSoloTexto?: boolean
  /** 'completo' = formulario completo scrolleable (drawer expandido). 'pasos' = wizard paso a paso (drawer comprimido). */
  modo: 'completo' | 'pasos'
  /** Volver a la vista del carrito */
  onVolverCarrito: () => void
  /** Callback para notificar el título actual al drawer padre */
  onTituloChange?: (titulo: string) => void
  /** Texto personalizado para el botón del último paso (default: 'Guardar datos') */
  labelGuardar?: string
  /** Texto personalizado para confirmar datos ya completos. */
  labelConfirmar?: string
  /** Ítems opcionales para mostrar al revisar un checkout precargado. */
  itemsResumen?: {
    id: string
    nombre: string
    productoNombre?: string
    tieneSelectorMedallon?: boolean
    cantidad: number
    precio: string
    imagenUrl?: string | null
    varianteNombre?: string | null
    varianteSecundariaNombre?: string | null
    variantesExtra?: { nombre: string }[] | null
    agregados?: { id: number; nombre: string }[]
    ingredientesExcluidosNombres?: string[]
  }[]
  /** Presentación breve para la propuesta automática de repetir un pedido. */
  pedidoHabitual?: boolean
  /** El local está cerrado ahora mismo. Si solo se puede pedir por estar habilitados los pedidos programados, obliga a elegir un horario (no se puede pedir "para ahora"). */
  localCerrado?: boolean
  /** Sin Avisos automáticos, el cliente debe enviar el pedido desde su WhatsApp. */
  enviarPedidoWhatsapp?: boolean
  /** El local tiene su WhatsApp vinculado: el celular se toma del mensaje del pedido y no se pide. */
  telefonoPorWhatsapp?: boolean
  /** Bloquea toda confirmación mientras el alta del pedido está en curso. */
  submittingOrder?: boolean
  /** Contexto transitorio del Smart Link para atribuir exclusivamente el pedido final. */
  contextoMarketing?: ReturnType<typeof contextoParaPedidoMarketing>
  /** Código incluido en un Smart Link; se valida contra el total y se aplica automáticamente. */
  codigoPromocionalInicial?: string | null
  /** Ofrece "Tus Puntos de Club" también al revisar el pedido, no sólo al editarlo.
   * Es el único momento en que el cliente puede activar los canjes cuando el
   * checkout se confirma desde ahí. El alta pública recalcula el canje al crear
   * el pedido; el pedido de sala usa el `deliveryFee` guardado, así que en sala
   * no se ofrecen. */
  canjesPuntosEnRevision?: boolean
  /** Demo de la tienda (`?demo`, lib/demo.ts): la clienta de ejemplo trae sus puntos, el club y
   * su dirección guardada. No se consultan su historial ni sus puntos y no se guarda nada en este
   * navegador. */
  demo?: CheckoutDemo
  /** Acepta «Coordinar el envío» (dirección fuera de zona pero en la ciudad). El pedido en grupo no:
   * para la sala una dirección fuera de las zonas sigue fuera del área de delivery. */
  permiteCoordinarEnvio?: boolean
}

export function CheckoutDeliveryGrupal({
  restauranteId,
  restauranteUsername,
  itemsTotal,
  totalItems,
  onConfirmarClick,
  sendMessage,
  clienteId,
  clienteNombre,
  checkoutData,
  editSemaphore,
  restauranteDireccion,
  restauranteUbicacion,
  direccionSoloTexto: direccionSoloTextoProp,
  modo,
  onVolverCarrito,
  onTituloChange,
  labelGuardar,
  labelConfirmar,
  itemsResumen = [],
  pedidoHabitual = false,
  localCerrado = false,
  enviarPedidoWhatsapp = false,
  telefonoPorWhatsapp = false,
  submittingOrder = false,
  contextoMarketing,
  codigoPromocionalInicial,
  canjesPuntosEnRevision = false,
  demo,
  permiteCoordinarEnvio = true,
}: CheckoutDeliveryGrupalProps) {
  const esDemo = Boolean(demo)
  const [tipoPedido, setTipoPedido] = useState<'delivery' | 'takeaway'>(checkoutData?.tipoPedido || 'delivery')
  const [nombre, setNombre] = useState(checkoutData?.nombre || localStorage.getItem('cliente_nombre') || '')
  const [telefono, setTelefono] = useState(checkoutData?.telefono || localStorage.getItem('cliente_telefono') || '')
  // Si ya lo teníamos (puntos, direcciones guardadas) el celular se sigue mostrando para poder corregirlo.
  const [teniaTelefono] = useState(() => Boolean(telefono.trim()))
  const [direccion, setDireccion] = useState(checkoutData?.direccion || '')
  const [lat, setLat] = useState<number | null>(checkoutData?.lat ?? null)
  const [lng, setLng] = useState<number | null>(checkoutData?.lng ?? null)
  const [notas, setNotas] = useState(checkoutData?.notas || '')
  const [tipoDomicilio, setTipoDomicilio] = useState<'casa' | 'departamento' | null>(checkoutData?.tipoDomicilio ?? null)
  const [piso, setPiso] = useState('')
  const [numeroDepartamento, setNumeroDepartamento] = useState('')
  const [programarPedido, setProgramarPedido] = useState(!!(checkoutData?.horarioProgramado))
  const [horarioProgramado, setHorarioProgramado] = useState(checkoutData?.horarioProgramado || '')
  const [metodoPago, setMetodoPago] = useState<string | null>(checkoutData?.metodoPago ?? null)
  const [sucursales, setSucursales] = useState<Array<{
    id: number
    nombre: string
    direccion: string | null
    direccionLat: string | null
    direccionLng: string | null
    direccionCiudad: string | null
    /** Sus pedidos llegan a un WhatsApp vinculado: el celular sale del mensaje. */
    whatsappVinculadoPedidos?: boolean
  }>>([])
  const [sucursalSeleccionada, setSucursalSeleccionada] = useState<number | null>(checkoutData?.sucursalId ?? null)
  const [sucursalDelivery, setSucursalDelivery] = useState<number | null>(null)
  // Con el WhatsApp vinculado el celular llega con el mensaje del pedido. `telefonoPorWhatsapp` = todas
  // las líneas del local están vinculadas; si no, se decide por la sucursal a la que va el pedido (la
  // de retiro elegida o la que atiende la dirección), que manda el pedido a su propio WhatsApp.
  const sucursalDelPedido = tipoPedido === 'delivery'
    ? sucursalDelivery
    : (sucursales.length === 1 ? sucursales[0].id : sucursalSeleccionada)
  const celularPorWhatsapp = telefonoPorWhatsapp || (
    enviarPedidoWhatsapp && sucursalDelPedido != null &&
    sucursales.find((s) => s.id === sucursalDelPedido)?.whatsappVinculadoPedidos === true
  )
  // Lo que el cliente ya empezó a escribir no desaparece aunque después elija otra sucursal.
  const pedirTelefono = !celularPorWhatsapp || teniaTelefono || Boolean(telefono.trim())
  const faltaTelefono = (valor?: string | null) => pedirTelefono && !valor?.trim()
  const [availablePaymentMethods, setAvailablePaymentMethods] = useState<MetodoPublico[]>([])
  const [restauranteData, setRestauranteData] = useState<any>(null)
  const [isLoadingRestaurante, setIsLoadingRestaurante] = useState(false)
  const [franjas, setFranjas] = useState<FranjaHorario[]>([])
  const [direccionesGuardadas, setDireccionesGuardadas] = useState<DireccionGuardada[]>(() =>
    demo
      ? [{ ...demo.direccion, usadaEn: Date.now() }]
      : leerDireccionesCliente(restauranteId, checkoutData?.telefono || localStorage.getItem('cliente_telefono') || ''),
  )

  // El fee guardado ya puede venir en 0 por el canje de envío gratis; en ese caso
  // arranca en null para que la zona (o el fee del local) lo vuelva a resolver y
  // el canje se pueda deshacer.
  const [zonaDeliveryFee, setZonaDeliveryFee] = useState<number | null>(
    checkoutData && !checkoutData.canjeEnvioGratis ? checkoutData.deliveryFee : null,
  )
  const [zonaNombre, setZonaNombre] = useState<string | null>(checkoutData?.zonaNombre ?? null)
  const [isCheckingZona, setIsCheckingZona] = useState(false)
  const [fueraDeZona, setFueraDeZona] = useState(false)
  // Fuera de las zonas pero en la ciudad: el envío se acuerda por WhatsApp (check-zona lo dice).
  const [envioACoordinar, setEnvioACoordinar] = useState(checkoutData?.zonaNombre === ENVIO_A_COORDINAR)
  const [codigoInput, setCodigoInput] = useState('')
  const [codigoDescuentoId, setCodigoDescuentoId] = useState<number | null>(checkoutData?.codigoDescuentoId ?? null)
  const [montoDescuentoGuardado, setMontoDescuento] = useState(checkoutData?.montoDescuento ?? 0)
  const [cuponEnvioGratis, setCuponEnvioGratis] = useState(checkoutData?.cuponEnvioGratis ?? false)
  const [validandoCodigo, setValidandoCodigo] = useState(false)
  const [codigoError, setCodigoError] = useState<string | null>(null)
  const [codigoAutomaticoProcesado, setCodigoAutomaticoProcesado] = useState<string | null>(null)

  const [puntosDisponibles, setPuntosDisponibles] = useState<number | null>(demo ? demo.puntos : null)
  const [loadingPuntosCheckout, setLoadingPuntosCheckout] = useState(false)
  const [canjeEnvioGratis, setCanjeEnvioGratis] = useState(checkoutData?.canjeEnvioGratis ?? false)
  const [canjeDescuento, setCanjeDescuento] = useState(checkoutData?.canjeDescuento ?? false)

  const [paso, setPaso] = useState(0)
  const [editandoHabitual, setEditandoHabitual] = useState(false)
  const pasos: PasoCheckout[] = tipoPedido === 'delivery'
    ? ['tipo', 'datos', 'ubicacion', 'domicilio', 'extras']
    : ['tipo', 'datos', 'ubicacion', 'extras']

  const estoyEditando = editSemaphore?.clienteId === clienteId
  const alguienEditando = editSemaphore && !estoyEditando

  const codigoDescuentoEnabled = !restauranteData || restauranteData.codigoDescuentoEnabled === true
  const direccionSoloTexto = direccionSoloTextoProp === true || restauranteData?.direccionSoloTexto === true
  const envioCobraCadeteria = restauranteData?.envioCobraCadeteria === true
  const deliveryFeeOriginal = zonaDeliveryFee !== null
    ? zonaDeliveryFee
    : (direccionSoloTexto ? (parseFloat(restauranteData?.deliveryFee ?? '0') || 0) : 0)

  const configPuntos = demo
    ? demo.configuracionPuntos
    : restauranteData?.sistemaPuntos ? restauranteData?.configuracionPuntos : null
  const puntosActuales = puntosDisponibles ?? 0
  const puntosRequeridosEnvio = configPuntos?.permiteCanjeEnvioGratis ? Number(configPuntos.puntosEnvioGratis || 0) : 0
  const puntosRequeridosDescuento = configPuntos?.permiteCanjeDescuento ? Number(configPuntos.descuentoPuntosCosto || 0) : 0
  const montoMinimoDescuento = configPuntos?.permiteCanjeDescuento ? Number(configPuntos.descuentoMontoMinimo || 0) : 0
  const itemsTotalNum = parseFloat(itemsTotal)

  // Cada canje se mide con los puntos que deja el otro: el backend cobra los dos
  // sobre el mismo saldo y rechaza el pedido si no alcanza.
  const descuentoHabilitado = Boolean(configPuntos?.permiteCanjeDescuento) && itemsTotalNum >= montoMinimoDescuento
  const puntosTrasDescuento = canjeDescuento && descuentoHabilitado
    ? Math.max(0, puntosActuales - puntosRequeridosDescuento)
    : puntosActuales
  const puedeCanjearEnvio = tipoPedido === 'delivery'
    && !(codigoDescuentoId && cuponEnvioGratis)
    && Boolean(configPuntos?.permiteCanjeEnvioGratis)
    && deliveryFeeOriginal > 0
    && puntosTrasDescuento >= puntosRequeridosEnvio

  const deliveryFee = (canjeEnvioGratis && puedeCanjearEnvio) ? 0 : deliveryFeeOriginal

  const puntosRestantesDespuesEnvio = (canjeEnvioGratis && puedeCanjearEnvio) ? Math.max(0, puntosActuales - puntosRequeridosEnvio) : puntosActuales
  const puedeCanjearDescuento = descuentoHabilitado && puntosRestantesDespuesEnvio >= puntosRequeridosDescuento

  const montoDescuentoPuntos = () => configPuntos?.descuentoTipo === 'porcentaje'
    ? itemsTotalNum * (Number(configPuntos?.descuentoValor || 0) / 100)
    : Number(configPuntos?.descuentoValor || 0)

  const descuentoPuntosValor = (canjeDescuento && puedeCanjearDescuento) ? montoDescuentoPuntos() : 0

  const canjeEnvioActivo = canjeEnvioGratis && puedeCanjearEnvio
  // Envío que corresponde cobrar sin el canje. La zona resuelta manda sobre el
  // valor guardado, y el guardado sólo se usa si no quedó en 0 por el canje:
  // si no, deshacerlo cobraría envío 0.
  const feeGuardado = checkoutData && !checkoutData.canjeEnvioGratis ? checkoutData.deliveryFee : undefined
  const feeBase = tipoPedido === 'delivery'
    ? (zonaDeliveryFee ?? feeGuardado ?? deliveryFeeOriginal)
    : 0

  const montoDescuento = codigoDescuentoId && cuponEnvioGratis
    ? (tipoPedido === 'delivery' ? deliveryFee : 0) : montoDescuentoGuardado
  const cambiarTipoPedido = (nuevoTipo: 'delivery' | 'takeaway') => {
    setTipoPedido(nuevoTipo)
    if (cuponEnvioGratis && nuevoTipo !== 'delivery') {
      setCodigoDescuentoId(null)
      setMontoDescuento(0)
      setCuponEnvioGratis(false)
    }
  }
  const subtotalConEnvio = tipoPedido === 'delivery' ? itemsTotalNum + deliveryFee : itemsTotalNum
  const total = Math.max(0, subtotalConEnvio - montoDescuento - descuentoPuntosValor)
  const ciudadesSucursales = Array.from(new Set(
    sucursales.map((s) => s.direccionCiudad?.trim()).filter((city): city is string => Boolean(city)),
  ))
  const ubicacionesSucursales = sucursales.flatMap((s) => {
    const sucursalLat = Number(s.direccionLat)
    const sucursalLng = Number(s.direccionLng)
    return Number.isFinite(sucursalLat) && Number.isFinite(sucursalLng)
      ? [{ lat: sucursalLat, lng: sucursalLng }]
      : []
  })
  if (ubicacionesSucursales.length === 0 && restauranteUbicacion) ubicacionesSucursales.push(restauranteUbicacion)
  const direccionRetiro = sucursales.length === 1
    ? sucursales[0].direccion
    : restauranteDireccion

  useEffect(() => {
    // En la revisión previa igual hace falta el restaurante: de ahí salen la
    // configuración de puntos y el envío del local que alimentan los canjes.
    if (!restauranteUsername || (!estoyEditando && !pedidoHabitual && !canjesPuntosEnRevision) || restauranteData) return
    const fetchRestaurante = async () => {
      setIsLoadingRestaurante(true)
      try {
        const url = import.meta.env.VITE_API_URL || 'http://localhost:3000/api'
        const response = await fetch(`${url}/public/restaurante/${restauranteUsername}`)
        const data = await response.json()
        if (data.success && data.data?.restaurante) {
          const r = data.data.restaurante
          setAvailablePaymentMethods(Array.isArray(r.metodosPago) ? r.metodosPago : [])
          setRestauranteData(r)
          const s = Array.isArray(data.data.sucursales) ? data.data.sucursales : []
          setSucursales(s)
          if (s.length === 1) setSucursalSeleccionada(s[0].id)
          if (Array.isArray(data.data.franjas)) setFranjas(data.data.franjas)
          const delEn = r.deliveryEnabled !== false
          const tkEn = r.takeawayEnabled !== false
          if (delEn && !tkEn) setTipoPedido('delivery')
          else if (!delEn && tkEn) setTipoPedido('takeaway')
        }
      } catch { /* ignore */ }
      finally { setIsLoadingRestaurante(false) }
    }
    fetchRestaurante()
  }, [restauranteUsername, estoyEditando, pedidoHabitual, canjesPuntosEnRevision])

  useEffect(() => {
    if (!availablePaymentMethods.length) return
    const allowed = new Set(availablePaymentMethods.map(m => m.id))
    setMetodoPago(prev => {
      if (prev && allowed.has(prev)) return prev
      return availablePaymentMethods[0].id
    })
  }, [availablePaymentMethods])

  useEffect(() => {
    if (esDemo) return
    const telefonoNormalizado = normalizarTelefonoDireccion(telefono)
    if (!restauranteId || telefonoNormalizado.length < 8 || !restauranteData?.sistemaPuntos) {
      setPuntosDisponibles(null)
      return
    }
    let cancelado = false
    setLoadingPuntosCheckout(true)
    const timer = setTimeout(async () => {
      try {
        const url = import.meta.env.VITE_API_URL || 'http://localhost:3000/api'
        const res = await fetch(`${url}/public/restaurante/${restauranteId}/cliente/${encodeURIComponent(telefonoNormalizado)}`)
        if (res.ok) {
          const data = await res.json()
          if (!cancelado && data.success && data.data?.puntos !== undefined) {
            setPuntosDisponibles(data.data.puntos)
          } else if (!cancelado) {
            setPuntosDisponibles(0)
          }
        } else if (!cancelado) {
          setPuntosDisponibles(0)
        }
      } catch {
        if (!cancelado) setPuntosDisponibles(0)
      } finally {
        if (!cancelado) setLoadingPuntosCheckout(false)
      }
    }, 400)
    return () => {
      cancelado = true
      clearTimeout(timer)
    }
  }, [esDemo, restauranteId, telefono, restauranteData?.sistemaPuntos])

  useEffect(() => {
    if (esDemo) return
    const telefonoNormalizado = normalizarTelefonoDireccion(telefono)
    if (!restauranteId || telefonoNormalizado.length < 8) {
      setDireccionesGuardadas([])
      return
    }

    let locales = leerDireccionesCliente(restauranteId, telefonoNormalizado)
    // Migra la única dirección que guardaban las versiones anteriores.
    if (locales.length === 0) {
      const direccionAnterior = localStorage.getItem('cliente_direccion')?.trim()
      if (direccionAnterior) {
        const latGuardada = localStorage.getItem('cliente_lat')
        const lngGuardada = localStorage.getItem('cliente_lng')
        const latAnterior = latGuardada === null ? null : Number(latGuardada)
        const lngAnterior = lngGuardada === null ? null : Number(lngGuardada)
        locales = guardarDireccionCliente(
          restauranteId,
          telefonoNormalizado,
          direccionAnterior,
          latAnterior !== null && Number.isFinite(latAnterior) ? latAnterior : null,
          lngAnterior !== null && Number.isFinite(lngAnterior) ? lngAnterior : null,
        )
      }
    }
    setDireccionesGuardadas(locales)

    let cancelado = false
    const timer = window.setTimeout(() => {
      void sincronizarDireccionesCliente(restauranteId, telefonoNormalizado)
        .then((direcciones) => { if (!cancelado) setDireccionesGuardadas(direcciones) })
        .catch(() => { /* las sugerencias locales siguen disponibles sin conexión */ })
    }, 450)
    return () => {
      cancelado = true
      window.clearTimeout(timer)
    }
  }, [esDemo, restauranteId, telefono])

  useEffect(() => {
    if (!checkoutData) return
    if (checkoutData.tipoPedido) setTipoPedido(checkoutData.tipoPedido)
    if (checkoutData.nombre !== undefined && checkoutData.nombre !== null) setNombre(checkoutData.nombre)
    if (checkoutData.telefono !== undefined && checkoutData.telefono !== null) setTelefono(checkoutData.telefono)
    if (checkoutData.direccion !== undefined && checkoutData.direccion !== null) setDireccion(checkoutData.direccion)
    if (checkoutData.lat !== undefined) setLat(checkoutData.lat)
    if (checkoutData.lng !== undefined) setLng(checkoutData.lng)
    if (checkoutData.notas !== undefined && checkoutData.notas !== null) setNotas(checkoutData.notas)
    if (checkoutData.deliveryFee !== undefined && !checkoutData.canjeEnvioGratis) setZonaDeliveryFee(checkoutData.deliveryFee)
    if (checkoutData.zonaNombre !== undefined) setZonaNombre(checkoutData.zonaNombre)
    if (checkoutData.codigoDescuentoId !== undefined) setCodigoDescuentoId(checkoutData.codigoDescuentoId ?? null)
    if (checkoutData.montoDescuento !== undefined) setMontoDescuento(checkoutData.montoDescuento ?? 0)
    setCuponEnvioGratis(checkoutData.cuponEnvioGratis ?? false)
    if (checkoutData.metodoPago) setMetodoPago(checkoutData.metodoPago)
    if (checkoutData.horarioProgramado) {
      setProgramarPedido(true)
      setHorarioProgramado(checkoutData.horarioProgramado)
    }
    if (checkoutData.tipoDomicilio) setTipoDomicilio(checkoutData.tipoDomicilio)
    if (checkoutData.sucursalId) setSucursalSeleccionada(checkoutData.sucursalId)
    if (checkoutData.canjeEnvioGratis !== undefined) setCanjeEnvioGratis(checkoutData.canjeEnvioGratis)
    if (checkoutData.canjeDescuento !== undefined) setCanjeDescuento(checkoutData.canjeDescuento)
  }, [
    checkoutData?.nombre,
    checkoutData?.telefono,
    checkoutData?.direccion,
    checkoutData?.tipoPedido,
    checkoutData?.notas,
    checkoutData?.deliveryFee,
    checkoutData?.zonaNombre,
    checkoutData?.codigoDescuentoId,
    checkoutData?.montoDescuento, checkoutData?.cuponEnvioGratis,
    checkoutData?.metodoPago,
    checkoutData?.horarioProgramado,
    checkoutData?.tipoDomicilio,
    checkoutData?.sucursalId,
    checkoutData?.canjeEnvioGratis,
    checkoutData?.canjeDescuento,
  ])

  useEffect(() => {
    if (lat === null || lng === null || !restauranteId) {
      if (!checkoutData?.deliveryFee) {
        setZonaDeliveryFee(null)
        setZonaNombre(null)
      }
      setFueraDeZona(false)
      setEnvioACoordinar(false)
      setSucursalDelivery(null)
      return
    }
    const checkZona = async () => {
      setIsCheckingZona(true)
      setFueraDeZona(false)
      try {
        const url = import.meta.env.VITE_API_URL || 'http://localhost:3000/api'
        const res = await fetch(`${url}/public/restaurante/${restauranteId}/check-zona?lat=${lat}&lng=${lng}`)
        const data = await res.json()
        if (data.code === 'FUERA_DE_ZONA' || (data.envioACoordinar === true && !permiteCoordinarEnvio)) {
          setFueraDeZona(true)
          setEnvioACoordinar(false)
          setZonaDeliveryFee(null)
          setZonaNombre(null)
          setSucursalDelivery(null)
        } else if (data.success) {
          setFueraDeZona(false)
          setEnvioACoordinar(data.envioACoordinar === true)
          setZonaDeliveryFee(parseFloat(data.deliveryFee))
          setZonaNombre(data.zonaNombre || null)
          setSucursalDelivery(data.sucursalId ?? null)
        }
      } catch {
        setZonaDeliveryFee(null)
        setZonaNombre(null)
        setSucursalDelivery(null)
      } finally {
        setIsCheckingZona(false)
      }
    }
    checkZona()
  }, [lat, lng, restauranteId, permiteCoordinarEnvio])

  const handleAddressChange = useCallback((address: string, newLat: number | null, newLng: number | null) => {
    setDireccion(address)
    setLat(newLat)
    setLng(newLng)
    if (newLat === null || newLng === null) {
      setZonaDeliveryFee(null)
      setZonaNombre(null)
      setFueraDeZona(false)
      setSucursalDelivery(null)
    }
  }, [])

  const handleIniciarEdicion = () => {
    sendMessage({ type: 'INICIAR_EDICION_CHECKOUT', payload: { clienteId, clienteNombre } })
  }

  const handleCancelarEdicion = () => {
    sendMessage({ type: 'CANCELAR_EDICION_CHECKOUT', payload: { clienteId, clienteNombre } })
  }

  const validarCodigo = useCallback(async (codigo: string, automatico = false) => {
    if (!codigo.trim() || !restauranteId) return
    setValidandoCodigo(true)
    setCodigoError(null)
    try {
      const url = import.meta.env.VITE_API_URL || 'http://localhost:3000/api'
      const res = await fetch(`${url}/public/descuentos/validar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ restauranteId, codigo: codigo.trim().toUpperCase(), totalCarrito: Math.max(0, subtotalConEnvio - descuentoPuntosValor), tipoPedido, costoEnvio: tipoPedido === 'delivery' ? deliveryFee : 0 }),
      })
      const data = await res.json()
      if (data.success && data.data) {
        setCuponEnvioGratis(data.data.tipo === 'envio_gratis')
        const cuponId = data.data.codigoDescuentoId
        const monto = parseFloat(data.data.montoDescuento)
        setCodigoDescuentoId(cuponId)
        setMontoDescuento(monto)
        setCodigoInput(data.data.codigo)
        toast.success(data.data.tipo === 'envio_gratis' ? 'Envío gratis aplicado' : `${automatico ? 'Beneficio de la campaña aplicado' : 'Código aplicado'}: -$${monto.toFixed(0)}`)
        if (checkoutData && sendMessage) {
          const fee = checkoutData.tipoPedido === 'delivery' ? (checkoutData.deliveryFee ?? 0) : 0
          const itemsTot = parseFloat(checkoutData.itemsTotal || itemsTotal || '0')
          const nuevoTotal = Math.max(0, itemsTot + fee - monto - (checkoutData.descuentoPuntos ?? descuentoPuntosValor))
          sendMessage({
            type: 'MODIFICAR_CHECKOUT',
            payload: {
              clienteId,
              updates: {
                ...checkoutData,
                codigoDescuentoId: cuponId,
                cuponEnvioGratis: data.data.tipo === 'envio_gratis',
                montoDescuento: monto,
                total: nuevoTotal.toFixed(2),
              },
            },
          })
        }
      } else {
        setCodigoError(data.message || 'Código no válido')
        setCodigoDescuentoId(null)
        setMontoDescuento(0)
      }
    } catch {
      setCodigoError('Error al validar')
      setCodigoDescuentoId(null)
      setMontoDescuento(0)
    } finally {
      setValidandoCodigo(false)
    }
  }, [restauranteId, subtotalConEnvio, tipoPedido, deliveryFee, checkoutData, sendMessage, clienteId, itemsTotal, descuentoPuntosValor])

  const handleValidarCodigo = () => void validarCodigo(codigoInput)

  useEffect(() => {
    const codigo = codigoPromocionalInicial?.trim().toUpperCase()
    // El toggle gatea el input MANUAL y los códigos del local; un cupón del sistema que llegó en el
    // link se auto-aplica igual, porque es el beneficio que la campaña prometió al cliente.
    if (!codigo || codigoAutomaticoProcesado === codigo || (codigoDescuentoId && montoDescuento > 0) || (!codigoDescuentoEnabled && !esCuponDelSistema(codigo)) || itemsTotalNum === 0) return
    setCodigoAutomaticoProcesado(codigo)
    setCodigoInput(codigo)
    void validarCodigo(codigo, true)
  }, [codigoPromocionalInicial, codigoAutomaticoProcesado, codigoDescuentoEnabled, codigoDescuentoId, montoDescuento, itemsTotalNum, validarCodigo])

  const quitarCodigo = () => {
    setCodigoInput('')
    setCodigoDescuentoId(null)
    setMontoDescuento(0)
    setCodigoError(null)
    if (checkoutData && sendMessage) {
      const fee = checkoutData.tipoPedido === 'delivery' ? (checkoutData.deliveryFee ?? 0) : 0
      const itemsTot = parseFloat(checkoutData.itemsTotal || itemsTotal || '0')
      const nuevoTotal = Math.max(0, itemsTot + fee - (checkoutData.descuentoPuntos ?? descuentoPuntosValor))
      sendMessage({
        type: 'MODIFICAR_CHECKOUT',
        payload: {
          clienteId,
          updates: {
            ...checkoutData,
            codigoDescuentoId: null,
            cuponEnvioGratis: false,
            montoDescuento: 0,
            total: nuevoTotal.toFixed(2),
          },
        },
      })
    }
  }

  const handleGuardarEdicion = () => {
    if (submittingOrder) return
    if (tipoPedido === 'delivery' && (!nombre.trim() || faltaTelefono(telefono) || !direccion.trim())) {
      toast.error('Completa nombre, celular y dirección')
      return
    }
    if (tipoPedido === 'takeaway' && (!nombre.trim() || faltaTelefono(telefono))) {
      toast.error('Completa nombre y celular')
      return
    }
    if (tipoPedido === 'delivery' && !direccionSoloTexto && (lat === null || lng === null)) {
      toast.error('Selecciona una dirección de las sugerencias')
      return
    }
    if (tipoPedido === 'delivery' && fueraDeZona) {
      toast.error('La dirección está fuera del área de delivery')
      return
    }
    if (tipoPedido === 'delivery' && !tipoDomicilio) {
      toast.error('Indicá si es casa o departamento')
      return
    }
    if (tipoPedido === 'delivery' && tipoDomicilio === 'departamento' && (!piso.trim() || !numeroDepartamento.trim())) {
      toast.error('Ingresá el piso y el número de departamento')
      return
    }
    if (tipoPedido === 'takeaway' && sucursales.length > 1 && !sucursalSeleccionada) {
      toast.error('Seleccioná un local de retiro')
      return
    }
    const requiereHorarioProgramado = usarFranjas ? franjaObligatoria : (programacionObligatoria || programarPedido)
    if (requiereHorarioProgramado && !horarioProgramado.trim()) {
      toast.error(usarFranjas ? 'Seleccioná un horario de entrega' : (localCerrado ? 'El local está cerrado, indicá a qué hora querés tu pedido' : 'Ingresa el horario para tu pedido'))
      return
    }

    const notasLimpias = (notas || '').replace(/[^\x20-\x7E\xA0-\xFF\n]/g, '').trim()
    const notasFinal = (tipoPedido === 'delivery' && tipoDomicilio === 'departamento')
      ? (notasLimpias ? `Piso ${(piso || '').trim()} Dpto ${(numeroDepartamento || '').trim()}\n${notasLimpias}` : `Piso ${(piso || '').trim()} Dpto ${(numeroDepartamento || '').trim()}`)
      : notasLimpias

    const sucursalId = tipoPedido === 'delivery'
      ? (sucursalDelivery ?? null)
      : (sucursales.length === 1 ? sucursales[0].id : sucursalSeleccionada) ?? null

    const updates: Record<string, unknown> = {
      tipoPedido,
      nombre: (nombre || '').trim(),
      telefono: (telefono || '').trim(),
      direccion: tipoPedido === 'delivery' ? (direccion || '').trim() : '',
      lat: tipoPedido === 'delivery' ? lat : null,
      lng: tipoPedido === 'delivery' ? lng : null,
      notas: notasFinal,
      tipoDomicilio: tipoPedido === 'delivery' ? tipoDomicilio : null,
      deliveryFee,
      zonaNombre,
      itemsTotal,
      total: total.toFixed(2),
      codigoDescuentoId: codigoDescuentoId ?? null,
      cuponEnvioGratis,
      montoDescuento,
      canjeEnvioGratis: canjeEnvioGratis && puedeCanjearEnvio,
      canjeDescuento: canjeDescuento && puedeCanjearDescuento,
      descuentoPuntos: descuentoPuntosValor,
      metodoPago: metodoPago ?? null,
      horarioProgramado: usarFranjas ? horarioProgramado : ((programacionObligatoria || programarPedido) ? horarioProgramado : ''),
      sucursalId,
      ...contextoMarketing,
      trackingClienteId: clienteId,
    }

    sendMessage({ type: 'MODIFICAR_CHECKOUT', payload: { clienteId, updates } })
    sendMessage({ type: 'ACEPTAR_EDICION_CHECKOUT', payload: { clienteId, clienteNombre } })

    // `cliente_nombre`/`cliente_telefono` son la identidad de quien está
    // comprando, no la del receptor: en una sala grupal guardar acá el celular
    // de otro participante hacía que los ítems siguientes se atribuyeran al
    // receptor y que el cliente propio del comensal no se registrara.
    // En la demo los datos son de la clienta de ejemplo: no se guardan.
    if (!demo && (!clienteNombre?.trim() || esMismoComensal(nombre, clienteNombre))) {
      localStorage.setItem('cliente_nombre', nombre.trim())
      localStorage.setItem('cliente_telefono', telefono.trim())
    }
  }

  const handleConfirmarPedido = () => {
    if (submittingOrder) return
    if (!checkoutData) {
      toast.error('Completa los datos de envío antes de confirmar')
      return
    }
    if (!checkoutData.nombre?.trim() || faltaTelefono(checkoutData.telefono)) {
      toast.error('Faltan nombre o celular')
      return
    }
    if (checkoutData.tipoPedido === 'delivery' && !checkoutData.direccion?.trim()) {
      toast.error('Falta la dirección de entrega')
      return
    }
    const efectivoDescuento = montoDescuento > 0 ? montoDescuento : (checkoutData.montoDescuento ?? 0)
    const efectivoCodigoId = codigoDescuentoId ?? checkoutData.codigoDescuentoId ?? null
    if (efectivoDescuento !== checkoutData.montoDescuento || efectivoCodigoId !== checkoutData.codigoDescuentoId) {
      const fee = checkoutData.tipoPedido === 'delivery' ? (checkoutData.deliveryFee ?? 0) : 0
      const itemsTot = parseFloat(checkoutData.itemsTotal || itemsTotal || '0')
      const totalCalc = Math.max(0, itemsTot + fee - efectivoDescuento - (checkoutData.descuentoPuntos ?? descuentoPuntosValor))
      const updates = {
        ...checkoutData,
        codigoDescuentoId: efectivoCodigoId,
        cuponEnvioGratis,
        montoDescuento: efectivoDescuento,
        total: totalCalc.toFixed(2),
      }
      sendMessage({ type: 'MODIFICAR_CHECKOUT', payload: { clienteId, updates } })
    }
    onConfirmarClick()
  }

  const guardarCambiosHabituales = () => {
    if (!checkoutData || submittingOrder) return
    if (!nombre.trim() || faltaTelefono(telefono)) {
      toast.error('Completa nombre y celular')
      return
    }
    if (checkoutData.tipoPedido === 'delivery') {
      if (!direccion.trim() || (!direccionSoloTexto && (lat === null || lng === null))) {
        toast.error(direccionSoloTexto ? 'Ingresa una dirección válida' : 'Selecciona una dirección válida')
        return
      }
      if (!direccionSoloTexto && fueraDeZona) {
        toast.error('La dirección está fuera del área de delivery')
        return
      }
    }
    if (!metodoPago) {
      toast.error('Selecciona un método de pago')
      return
    }

    const fee = checkoutData.tipoPedido === 'delivery' ? deliveryFee : 0
    const itemsTot = parseFloat(itemsTotal)
    const descEfectivo = cuponEnvioGratis ? montoDescuento : (checkoutData.montoDescuento ?? montoDescuento)
    // Los canjes se guardan con su bandera: el backend recalcula el envío desde las
    // zonas y sólo bonifica si la bandera viaja en el pedido.
    const envioCanjeado = canjeEnvioActivo
    const descuentoCanjeado = canjeDescuento && puedeCanjearDescuento
    const puntosDesc = descuentoCanjeado ? descuentoPuntosValor : 0
    const nuevoTotal = Math.max(0, itemsTot + fee - descEfectivo - puntosDesc)
    const updates: CheckoutDeliveryData = {
      ...checkoutData,
      nombre: nombre.trim(),
      telefono: telefono.trim(),
      direccion: checkoutData.tipoPedido === 'delivery' ? direccion.trim() : '',
      lat: checkoutData.tipoPedido === 'delivery' ? lat : null,
      lng: checkoutData.tipoPedido === 'delivery' ? lng : null,
      deliveryFee: checkoutData.tipoPedido === 'delivery' ? deliveryFee : 0,
      zonaNombre: checkoutData.tipoPedido === 'delivery' ? zonaNombre : null,
      sucursalId: checkoutData.tipoPedido === 'delivery' && !direccionSoloTexto
        ? (sucursalDelivery ?? checkoutData.sucursalId)
        : checkoutData.sucursalId,
      metodoPago,
      itemsTotal,
      codigoDescuentoId: checkoutData.codigoDescuentoId ?? codigoDescuentoId ?? null,
      cuponEnvioGratis,
      montoDescuento: descEfectivo,
      canjeEnvioGratis: envioCanjeado,
      canjeDescuento: descuentoCanjeado,
      descuentoPuntos: puntosDesc,
      total: nuevoTotal.toFixed(2),
    }
    sendMessage({ type: 'MODIFICAR_CHECKOUT', payload: { clienteId, updates } })
    if (demo) {
      setEditandoHabitual(false)
      return
    }
    if (!clienteNombre?.trim() || esMismoComensal(updates.nombre, clienteNombre)) {
      localStorage.setItem('cliente_nombre', updates.nombre)
      localStorage.setItem('cliente_telefono', updates.telefono)
    }
    if (updates.tipoPedido === 'delivery') {
      localStorage.setItem('cliente_direccion', updates.direccion)
      if (updates.lat != null) localStorage.setItem('cliente_lat', String(updates.lat))
      if (updates.lng != null) localStorage.setItem('cliente_lng', String(updates.lng))
    }
    setEditandoHabitual(false)
  }

  useEffect(() => {
    if (!checkoutData && !editSemaphore && !estoyEditando) {
      handleIniciarEdicion()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (estoyEditando) setPaso(0)
  }, [estoyEditando])

  const validarPaso = (p: number): boolean => {
    const k = pasos[p]
    if (k === 'datos') {
      if (!nombre.trim() || faltaTelefono(telefono)) { toast.error('Completa nombre y celular'); return false }
    }
    if (k === 'ubicacion') {
      if (tipoPedido === 'delivery') {
        if (!direccion.trim()) { toast.error('Ingresa la dirección'); return false }
        if (!direccionSoloTexto && (lat === null || lng === null)) { toast.error('Selecciona una dirección de las sugerencias'); return false }
        if (fueraDeZona) { toast.error('La dirección está fuera del área de delivery'); return false }
      } else {
        if (sucursales.length > 1 && !sucursalSeleccionada) { toast.error('Seleccioná un local de retiro'); return false }
      }
    }
    if (k === 'domicilio') {
      if (!tipoDomicilio) { toast.error('Indicá si es casa o departamento'); return false }
      if (tipoDomicilio === 'departamento' && (!piso.trim() || !numeroDepartamento.trim())) { toast.error('Ingresá el piso y el número de departamento'); return false }
    }
    if (k === 'extras') {
      const requiere = usarFranjas ? franjaObligatoria : (programacionObligatoria || programarPedido)
      if (requiere && !horarioProgramado.trim()) { toast.error(usarFranjas ? 'Seleccioná un horario de entrega' : (localCerrado ? 'El local está cerrado, indicá a qué hora querés tu pedido' : 'Ingresa el horario para tu pedido')); return false }
    }
    return true
  }

  const handleSiguiente = () => {
    if (!validarPaso(paso)) return
    if (paso < pasos.length - 1) setPaso(paso + 1)
    else handleGuardarEdicion()
  }

  const handleAtras = () => {
    if (estoyEditando && modo === 'pasos' && paso > 0) { setPaso(paso - 1); return }
    if (estoyEditando) handleCancelarEdicion()
    onVolverCarrito()
  }

  const paymentTitle = (m: MetodoPublico) => {
    switch (m.id) {
      case 'cash': return 'Efectivo'
      case 'manual_transfer': return 'Transferencia manual'
      case 'transferencia_automatica_cucuru':
      case 'transferencia_automatica_talo': return 'Transferencia automática'
      case 'mercadopago_checkout': return 'Mercado Pago'
      case 'mercadopago_bricks': return 'Tarjeta'
      default: return m.label
    }
  }

  const paymentIcon = (m: MetodoPublico) => {
    const cls = `w-4 h-4 shrink-0 ${metodoPago === m.id ? 'text-foreground' : 'text-muted-foreground'}`
    if (m.id === 'cash') return <Banknote className={cls} />
    if (m.id === 'mercadopago_checkout') return <Wallet className={cls} />
    if (m.id === 'mercadopago_bricks') return <CreditCard className={cls} />
    return <CreditCard className={cls} />
  }

  const datosCompletos = checkoutData &&
    checkoutData.nombre?.trim() &&
    checkoutData.telefono?.trim() &&
    (checkoutData.tipoPedido === 'takeaway' || (checkoutData.direccion?.trim() && (direccionSoloTexto || (checkoutData.lat != null && checkoutData.lng != null))))

  const delEn = restauranteData ? restauranteData.deliveryEnabled !== false : true
  const tkEn = restauranteData ? restauranteData.takeawayEnabled !== false : true
  const permitirProgramar = !!restauranteData?.permitirPedidosProgramados
  const usarFranjas = !!restauranteData?.usarFranjasHorario
  // Si el local está cerrado y solo se puede pedir porque están habilitados los pedidos programados,
  // el cliente está obligado a elegir un horario (no puede pedir "para ahora"), igual que con soloPedidosProgramados.
  // La opción "Lo antes posible" solo existe cuando NO es obligatorio programar (local abierto y se puede pedir para ahora).
  const programacionObligatoria = permitirProgramar && (!!restauranteData?.soloPedidosProgramados || localCerrado)
  const franjaObligatoria = usarFranjas && programacionObligatoria

  const inputCls = "h-12 rounded-2xl bg-secondary/60 border-0 shadow-none ring-0 focus-visible:ring-0 focus-visible:ring-offset-0 text-base px-4"

  const direccionesRecomendables = direccionesGuardadas.filter((item) =>
    direccionSoloTexto || (item.lat !== null && item.lng !== null),
  )
  const renderDireccionesGuardadas = (compacta = false) => direccionesRecomendables.length > 0 ? (
    <div className="space-y-2">
      <p className="px-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Tus direcciones</p>
      <div className={compacta ? 'flex gap-2 overflow-x-auto pb-1' : 'space-y-2'}>
        {direccionesRecomendables.map((item) => {
          const seleccionada = normalizarDireccion(item.direccion) === normalizarDireccion(direccion)
          return (
            <button
              key={normalizarDireccion(item.direccion)}
              type="button"
              aria-pressed={seleccionada}
              onClick={() => handleAddressChange(item.direccion, item.lat, item.lng)}
              className={`${compacta ? 'min-w-[15rem] shrink-0' : 'w-full'} flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-left transition-colors ${
                seleccionada ? 'bg-primary/10 text-foreground' : 'bg-secondary/50 text-muted-foreground hover:bg-secondary/80 hover:text-foreground'
              }`}
            >
              <MapPin className={`h-4 w-4 shrink-0 ${seleccionada ? 'text-[color:var(--tienda-acento-legible,var(--primary))]' : ''}`} />
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{item.direccion}</span>
              {seleccionada && <Check className="h-4 w-4 shrink-0 text-[color:var(--tienda-acento-legible,var(--primary))]" />}
            </button>
          )
        })}
      </div>
    </div>
  ) : null

  // ===== Secciones del formulario =====

  const secTipo = (
    <section>
      {restauranteData && !delEn && !tkEn ? (
        <div className="flex items-center gap-2.5 px-4 py-3 bg-destructive/10 rounded-2xl">
          <AlertTriangle className="w-4 h-4 text-destructive shrink-0" />
          <p className="text-sm text-destructive font-medium">El local no está aceptando pedidos ahora.</p>
        </div>
      ) : (
        <div className="bg-secondary/60 rounded-2xl p-1 grid grid-cols-2 gap-1">
          <button
            type="button"
            className={`flex items-center justify-center gap-2 py-4 rounded-xl transition-all duration-200 ${
              restauranteData && !delEn
                ? 'opacity-40 cursor-not-allowed'
                : `cursor-pointer ${tipoPedido === 'delivery' ? 'bg-background shadow-sm' : ''}`
            }`}
            onClick={() => (!restauranteData || delEn) && cambiarTipoPedido('delivery')}
          >
            <MapPin className={`w-4 h-4 ${tipoPedido === 'delivery' ? 'text-[color:var(--tienda-acento-legible,var(--primary))]' : 'text-muted-foreground'}`} />
            <span className={`text-sm font-semibold ${tipoPedido === 'delivery' ? 'text-foreground' : 'text-muted-foreground'}`}>Delivery</span>
          </button>
          <button
            type="button"
            className={`flex items-center justify-center gap-2 py-4 rounded-xl transition-all duration-200 ${
              restauranteData && !tkEn
                ? 'opacity-40 cursor-not-allowed'
                : `cursor-pointer ${tipoPedido === 'takeaway' ? 'bg-background shadow-sm' : ''}`
            }`}
            onClick={() => (!restauranteData || tkEn) && cambiarTipoPedido('takeaway')}
          >
            <Store className={`w-4 h-4 ${tipoPedido === 'takeaway' ? 'text-[color:var(--tienda-acento-legible,var(--primary))]' : 'text-muted-foreground'}`} />
            <span className={`text-sm font-semibold ${tipoPedido === 'takeaway' ? 'text-foreground' : 'text-muted-foreground'}`}>Take Away</span>
          </button>
        </div>
      )}
    </section>
  )

  const secDatos = (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider px-1">Nombre</Label>
        <Input id="nombre-grupal" placeholder="Quien recibe el pedido" className={inputCls} value={nombre || ''} onChange={e => setNombre(e.target.value)} />
      </div>
      {pedirTelefono ? (
        <div className="space-y-2">
          <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider px-1">Celular</Label>
          <Input id="telefono-grupal" type="tel" placeholder="Ej: 5491112345678" className={inputCls} value={telefono || ''} onChange={e => setTelefono((e.target.value || '').replace(/\D/g, ''))} />
        </div>
      ) : (
        <p className="flex items-start gap-2 px-1 text-xs text-muted-foreground">
          <MessageCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          No hace falta tu celular: lo tomamos del WhatsApp cuando nos mandes el pedido.
        </p>
      )}
    </div>
  )

  const secUbicacion = (
    <div className="space-y-5">
      {tipoPedido === 'takeaway' && sucursales.length > 1 && (
        <div className="space-y-2">
          <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider px-1">¿En qué local retirás?</Label>
          <div className="space-y-2">
            {sucursales.map(s => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSucursalSeleccionada(s.id)}
                className={`w-full flex items-center gap-3 px-4 py-3.5 rounded-2xl transition-all duration-200 text-left ${sucursalSeleccionada === s.id ? 'bg-primary/10' : 'bg-secondary/50 hover:bg-secondary/80'}`}
              >
                <Store className={`w-4 h-4 shrink-0 ${sucursalSeleccionada === s.id ? 'text-[color:var(--tienda-acento-legible,var(--primary))]' : 'text-muted-foreground'}`} />
                <div className="flex-1 min-w-0">
                  <p className="font-semibold text-sm">{s.nombre}</p>
                  {s.direccion && <p className="text-xs text-muted-foreground mt-0.5">{s.direccion}</p>}
                </div>
                {sucursalSeleccionada === s.id && <Check className="w-4 h-4 text-[color:var(--tienda-acento-legible,var(--primary))] shrink-0" />}
              </button>
            ))}
          </div>
        </div>
      )}

      {tipoPedido === 'delivery' && (
        <div className="space-y-3 animate-in fade-in slide-in-from-top-2">
          <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider px-1">Dirección de entrega</Label>
          {direccionSoloTexto ? (
            <Input value={direccion} onChange={(event) => handleAddressChange(event.target.value, null, null)} placeholder="Ej: Calle 123, barrio, ciudad" className={inputCls} autoComplete="street-address" />
          ) : (
            <AddressAutocomplete
              value={direccion}
              onChange={handleAddressChange}
              placeholder={ciudadesSucursales.length === 1
                ? `Ej: calle y número, ${ciudadesSucursales[0]}`
                : 'Ej: calle y número'}
              allowedCities={ciudadesSucursales}
              biasLocations={ubicacionesSucursales}
            />
          )}
          {renderDireccionesGuardadas()}
          {!direccionSoloTexto && lat !== null && lng !== null && <AddressMapPreview lat={lat} lng={lng} />}
          {!direccionSoloTexto && lat !== null && lng !== null && direccion && (
            <div className="animate-in fade-in duration-300">
              {isCheckingZona ? (
                <div className="flex items-center gap-2.5 px-4 py-3 bg-secondary/50 rounded-2xl">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-muted-foreground" />
                  <span className="text-sm text-muted-foreground">Verificando zona de delivery...</span>
                </div>
              ) : fueraDeZona ? (
                <div className="flex items-center gap-2.5 px-4 py-3 bg-destructive/10 rounded-2xl">
                  <AlertTriangle className="w-4 h-4 text-destructive shrink-0" />
                  <span className="text-sm text-destructive font-medium">Fuera del área de delivery. Probá Take Away.</span>
                </div>
              ) : envioACoordinar ? (
                <div className="px-4 py-3 bg-secondary/50 rounded-2xl space-y-1">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <Truck className="w-4 h-4 text-muted-foreground shrink-0" />
                      <span className="text-sm font-medium text-foreground">{ENVIO_A_COORDINAR}</span>
                    </div>
                    <span className="text-sm font-bold">{ENVIO_A_COORDINAR_VALOR}</span>
                  </div>
                  <p className="text-xs text-muted-foreground">{ENVIO_A_COORDINAR_AYUDA}</p>
                </div>
              ) : zonaDeliveryFee !== null ? (
                <div className="flex items-center justify-between px-4 py-3 bg-secondary/50 rounded-2xl">
                  <div className="flex items-center gap-2.5">
                    <Truck className="w-4 h-4 text-muted-foreground shrink-0" />
                    <span className="text-sm font-medium text-foreground">Envío{zonaNombre ? ` · ${zonaNombre}` : ''}</span>
                  </div>
                  <span className="text-sm font-bold">
                    {deliveryFee === 0 ? textoEnvioSinCargo(envioCobraCadeteria) : `$${deliveryFee.toFixed(0)}`}
                  </span>
                </div>
              ) : null}
            </div>
          )}
        </div>
      )}

      {tipoPedido === 'takeaway' && direccionRetiro && sucursales.length <= 1 && (
        <div className="flex items-center gap-2.5 px-4 py-3 bg-secondary/50 rounded-2xl">
          <MapPin className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
          <span className="text-sm text-muted-foreground">Retirás en <span className="font-semibold text-foreground">{direccionRetiro}</span></span>
        </div>
      )}
    </div>
  )

  const secDomicilio = (
    <div className="space-y-4 animate-in fade-in slide-in-from-right-2">
      <p className="px-1 text-sm text-muted-foreground">Esto nos ayuda a entregar tu pedido sin demoras.</p>
      <div className="bg-secondary/60 rounded-2xl p-1 grid grid-cols-2 gap-1">
        <button
          type="button"
          className={`flex items-center justify-center gap-2 py-4 rounded-xl transition-all duration-200 cursor-pointer ${tipoDomicilio === 'casa' ? 'bg-background shadow-sm' : ''}`}
          onClick={() => { setTipoDomicilio('casa'); setPiso(''); setNumeroDepartamento('') }}
        >
          <Home className={`w-4 h-4 ${tipoDomicilio === 'casa' ? 'text-[color:var(--tienda-acento-legible,var(--primary))]' : 'text-muted-foreground'}`} />
          <span className={`text-sm font-semibold ${tipoDomicilio === 'casa' ? 'text-foreground' : 'text-muted-foreground'}`}>Casa</span>
        </button>
        <button
          type="button"
          className={`flex items-center justify-center gap-2 py-4 rounded-xl transition-all duration-200 cursor-pointer ${tipoDomicilio === 'departamento' ? 'bg-background shadow-sm' : ''}`}
          onClick={() => setTipoDomicilio('departamento')}
        >
          <Building2 className={`w-4 h-4 ${tipoDomicilio === 'departamento' ? 'text-[color:var(--tienda-acento-legible,var(--primary))]' : 'text-muted-foreground'}`} />
          <span className={`text-sm font-semibold ${tipoDomicilio === 'departamento' ? 'text-foreground' : 'text-muted-foreground'}`}>Departamento</span>
        </button>
      </div>
      {tipoDomicilio === 'departamento' && (
        <div className="grid grid-cols-2 gap-3 animate-in fade-in slide-in-from-top-2">
          <div className="space-y-2">
            <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider px-1">Piso</Label>
            <Input id="piso-grupal" placeholder="Ej: 4" className={inputCls} value={piso} onChange={e => setPiso(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider px-1">Depto</Label>
            <Input id="depto-grupal" placeholder="Ej: C" className={inputCls} value={numeroDepartamento} onChange={e => setNumeroDepartamento(e.target.value.toUpperCase())} />
          </div>
        </div>
      )}
    </div>
  )

  // Los canjes se activan tocando las tarjetas: en el asistente los persiste
  // "Guardar datos" y en la revisión previa se avisa en el momento, porque el
  // pedido se crea con el estado ya guardado y no hay un paso que lo propague.
  const notificarCanje = (envio: boolean, desc: boolean) => {
    if (estoyEditando || !checkoutData || !sendMessage) return
    const fee = envio ? 0 : feeBase
    const descPuntos = desc ? montoDescuentoPuntos() : 0
    const itemsTot = parseFloat(checkoutData.itemsTotal || itemsTotal || '0')
    const nuevoTotal = Math.max(0, itemsTot + fee - (checkoutData.montoDescuento ?? montoDescuento) - descPuntos)
    sendMessage({
      type: 'MODIFICAR_CHECKOUT',
      payload: {
        clienteId,
        updates: {
          ...checkoutData,
          canjeEnvioGratis: envio,
          canjeDescuento: desc,
          descuentoPuntos: descPuntos,
          deliveryFee: fee,
          total: nuevoTotal.toFixed(2),
        },
      },
    })
  }

  // El backend cobra los dos canjes sobre el mismo saldo y aplica primero el envío,
  // así que activar uno puede dejar al otro sin puntos: el par se resuelve junto y
  // lo que no se manda también se apaga en pantalla.
  const alternarCanjes = (quererEnvio: boolean, quererDescuento: boolean) => {
    const envio = quererEnvio && puedeCanjearEnvio
    const desc = quererDescuento
      && descuentoHabilitado
      && puntosActuales - (envio ? puntosRequeridosEnvio : 0) >= puntosRequeridosDescuento
    setCanjeEnvioGratis(envio)
    setCanjeDescuento(desc)
    notificarCanje(envio, desc)
    return { envio, desc }
  }

  const alternarCanjeEnvioGratis = () => {
    if (!canjeEnvioGratis && !puedeCanjearEnvio) return
    const { envio } = alternarCanjes(!canjeEnvioGratis, canjeDescuento)
    if (envio) toast.success('¡Envío gratis activado!')
  }

  const alternarCanjeDescuento = () => {
    if (!canjeDescuento && !puedeCanjearDescuento) return
    const { desc } = alternarCanjes(canjeEnvioGratis, !canjeDescuento)
    if (desc) toast.success('¡Descuento activado!')
  }

  const secPuntos = configPuntos && (puntosDisponibles !== null || loadingPuntosCheckout) ? (
    <div className="space-y-3 rounded-2xl bg-amber-500/10 border border-amber-500/20 p-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400 font-bold text-sm">
          <Sparkles className="w-4 h-4" />
          <span>Tus Puntos de Club</span>
        </div>
        <span className="text-xs font-black bg-amber-500 text-white rounded-full px-2.5 py-0.5">
          {loadingPuntosCheckout ? '...' : `${puntosDisponibles ?? 0} pts`}
        </span>
      </div>

      <div className="space-y-2 pt-1">
        {tipoPedido === 'delivery' && configPuntos.permiteCanjeEnvioGratis && deliveryFeeOriginal > 0 && (
          <button
            type="button"
            disabled={!puedeCanjearEnvio && !canjeEnvioGratis}
            onClick={alternarCanjeEnvioGratis}
            className={`w-full flex items-center justify-between p-3 rounded-xl border text-left transition-all ${
              canjeEnvioGratis
                ? 'bg-amber-500/20 border-amber-500 text-foreground font-semibold'
                : puedeCanjearEnvio
                ? 'bg-background/60 border-border hover:bg-background'
                : 'opacity-50 cursor-not-allowed bg-background/30 border-dashed border-border'
            }`}
          >
            <div>
              <p className="text-xs font-bold">Envío gratis</p>
              <p className="text-[11px] text-muted-foreground">
                Costo: {configPuntos.puntosEnvioGratis} pts
                {!puedeCanjearEnvio && !canjeEnvioGratis && ` (Te faltan ${configPuntos.puntosEnvioGratis - (puntosDisponibles ?? 0)} pts)`}
              </p>
            </div>
            <div className={`w-5 h-5 rounded-md flex items-center justify-center border ${canjeEnvioGratis ? 'bg-amber-500 border-amber-500 text-white' : 'border-muted-foreground/40'}`}>
              {canjeEnvioGratis && <Check className="w-3.5 h-3.5" />}
            </div>
          </button>
        )}

        {configPuntos.permiteCanjeDescuento && (
          <button
            type="button"
            disabled={!puedeCanjearDescuento && !canjeDescuento}
            onClick={alternarCanjeDescuento}
            className={`w-full flex items-center justify-between p-3 rounded-xl border text-left transition-all ${
              canjeDescuento
                ? 'bg-amber-500/20 border-amber-500 text-foreground font-semibold'
                : puedeCanjearDescuento
                ? 'bg-background/60 border-border hover:bg-background'
                : 'opacity-50 cursor-not-allowed bg-background/30 border-dashed border-border'
            }`}
          >
            <div>
              <p className="text-xs font-bold">
                Descuento de {configPuntos.descuentoTipo === 'porcentaje' ? `${configPuntos.descuentoValor}%` : `${configPuntos.descuentoValor}`}
              </p>
              <p className="text-[11px] text-muted-foreground">
                Costo: {configPuntos.descuentoPuntosCosto} pts
                {itemsTotalNum < Number(configPuntos.descuentoMontoMinimo || 0) && ` (Mínimo ${configPuntos.descuentoMontoMinimo})`}
                {!puedeCanjearDescuento && !canjeDescuento && puntosRestantesDespuesEnvio < Number(configPuntos.descuentoPuntosCosto || 0) && ` (Te faltan ${Number(configPuntos.descuentoPuntosCosto || 0) - puntosRestantesDespuesEnvio} pts)`}
              </p>
            </div>
            <div className={`w-5 h-5 rounded-md flex items-center justify-center border ${canjeDescuento ? 'bg-amber-500 border-amber-500 text-white' : 'border-muted-foreground/40'}`}>
              {canjeDescuento && <Check className="w-3.5 h-3.5" />}
            </div>
          </button>
        )}
      </div>
    </div>
  ) : null

  const secExtras = (
    <div className="space-y-5">
      <div className="space-y-2">
        <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider px-1">Notas <span className="normal-case font-normal">(opcional)</span></Label>
        <Textarea
          id="notas-grupal"
          placeholder="Ej: El timbre no anda..."
          className="rounded-2xl bg-secondary/60 border-0 shadow-none ring-0 focus-visible:ring-0 focus-visible:ring-offset-0 resize-none text-base min-h-[90px] px-4 py-3"
          value={notas}
          onChange={(e: any) => setNotas(e.target.value)}
        />
      </div>

      {restauranteData?.permitirPedidosProgramados && (
        usarFranjas ? (
          <div className="space-y-2">
            <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider px-1">
              Horario de entrega {franjaObligatoria && <span className="text-destructive">*</span>}
            </Label>
            <p className="text-xs text-muted-foreground px-1">
              {franjaObligatoria ? 'Seleccioná un horario para continuar con tu pedido' : 'Elegí cuándo querés recibirlo'}
            </p>
            {/* "Lo antes posible" solo cuando el local está abierto y se puede pedir para ahora */}
            {!programacionObligatoria && (
              <button
                type="button"
                onClick={() => setHorarioProgramado('')}
                className={`w-full flex items-center gap-3 px-4 py-3.5 rounded-2xl transition-all duration-200 ${horarioProgramado === '' ? 'bg-primary/10' : 'bg-secondary/50 hover:bg-secondary/80'}`}
              >
                <Zap className={`w-4 h-4 shrink-0 ${horarioProgramado === '' ? 'text-[color:var(--tienda-acento-legible,var(--primary))]' : 'text-muted-foreground'}`} />
                <span className={`text-sm font-semibold ${horarioProgramado === '' ? 'text-[color:var(--tienda-acento-legible,var(--primary))]' : 'text-foreground'}`}>Lo antes posible</span>
                {horarioProgramado === '' && <Check className="w-4 h-4 text-[color:var(--tienda-acento-legible,var(--primary))] shrink-0 ml-auto" />}
              </button>
            )}
            {franjas.length > 0 ? (
              <div className="grid grid-cols-2 gap-2">
                {franjas.map(f => {
                  const valor = `${f.horaInicio}-${f.horaFin}`
                  const selected = horarioProgramado === valor
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setHorarioProgramado(selected && !franjaObligatoria ? '' : valor)}
                      className={`flex flex-col items-center justify-center p-3 rounded-2xl transition-all duration-200 ${selected ? 'bg-primary/10' : 'bg-secondary/50 hover:bg-secondary/80'}`}
                    >
                      <span className={`font-semibold text-sm ${selected ? 'text-[color:var(--tienda-acento-legible,var(--primary))]' : 'text-foreground'}`}>{f.nombre}</span>
                      <span className="text-xs text-muted-foreground">{f.horaInicio} – {f.horaFin}</span>
                    </button>
                  )
                })}
              </div>
            ) : (
              <div className="px-4 py-3 bg-secondary/50 rounded-2xl text-sm text-muted-foreground">
                No hay horarios disponibles por el momento.
              </div>
            )}
          </div>
        ) : programacionObligatoria ? (
          <div className="space-y-2">
            <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider px-1">
              Horario de entrega <span className="text-destructive">*</span>
            </Label>
            <p className="text-xs text-muted-foreground px-1">
              {localCerrado
                ? 'El local está cerrado. Indicá a qué hora querés recibir tu pedido.'
                : 'Indicá a qué hora querés recibir tu pedido.'}
            </p>
            <input
              id="horario-grupal"
              type="time"
              className="w-full h-12 rounded-2xl bg-secondary/60 px-4 text-base font-semibold text-foreground border-0 outline-none"
              value={horarioProgramado}
              onChange={e => setHorarioProgramado(e.target.value)}
            />
          </div>
        ) : (
          <div className="space-y-2">
            <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider px-1">¿Cuándo lo querés?</Label>
            <div className="bg-secondary/60 rounded-2xl p-1 grid grid-cols-2 gap-1">
              <button
                type="button"
                className={`flex items-center justify-center gap-2 py-4 rounded-xl transition-all duration-200 cursor-pointer ${!programarPedido ? 'bg-background shadow-sm' : ''}`}
                onClick={() => { setProgramarPedido(false); setHorarioProgramado('') }}
              >
                <Zap className={`w-4 h-4 ${!programarPedido ? 'text-[color:var(--tienda-acento-legible,var(--primary))]' : 'text-muted-foreground'}`} />
                <span className={`text-sm font-semibold ${!programarPedido ? 'text-foreground' : 'text-muted-foreground'}`}>Lo antes posible</span>
              </button>
              <button
                type="button"
                className={`flex items-center justify-center gap-2 py-4 rounded-xl transition-all duration-200 cursor-pointer ${programarPedido ? 'bg-background shadow-sm' : ''}`}
                onClick={() => setProgramarPedido(true)}
              >
                <Clock className={`w-4 h-4 ${programarPedido ? 'text-[color:var(--tienda-acento-legible,var(--primary))]' : 'text-muted-foreground'}`} />
                <span className={`text-sm font-semibold ${programarPedido ? 'text-foreground' : 'text-muted-foreground'}`}>Programar</span>
              </button>
            </div>
            {programarPedido && (
              <div className="animate-in fade-in slide-in-from-top-2 space-y-2">
                <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider px-1">¿A qué hora?</Label>
                <input
                  id="horario-grupal"
                  type="time"
                  className="w-full h-12 rounded-2xl bg-secondary/60 px-4 text-base font-semibold text-foreground border-0 outline-none"
                  value={horarioProgramado}
                  onChange={e => setHorarioProgramado(e.target.value)}
                />
              </div>
            )}
          </div>
        )
      )}

      {secPuntos}

      {/* El input manual depende del toggle del local; un cupón ya aplicado (por ejemplo, el que trajo
          el link de una campaña en un local sin códigos propios) se muestra igual, para que el cliente
          vea qué se le descontó y pueda sacarlo. */}
      {(codigoDescuentoEnabled || Boolean(codigoDescuentoId)) && (
        <div className="space-y-2">
          <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider px-1">Código de descuento <span className="normal-case font-normal">(opcional)</span></Label>
          {codigoDescuentoId ? (
            <div className="flex items-center justify-between px-4 py-3 rounded-2xl bg-secondary/60">
              <div className="flex items-center gap-2.5">
                <Tag className="w-3.5 h-3.5 text-muted-foreground" />
                <span className="text-sm font-semibold">{cuponEnvioGratis ? 'Envío gratis' : 'Descuento aplicado'} · -${montoDescuento.toFixed(0)}</span>
              </div>
              <button type="button" onClick={quitarCodigo} className="p-1.5 rounded-lg hover:bg-secondary/80 text-muted-foreground transition-colors">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <div className="flex gap-2">
              <Input
                id="codigo-grupal"
                placeholder="CODIGO10"
                className="h-12 rounded-2xl bg-secondary/60 border-0 shadow-none ring-0 focus-visible:ring-0 focus-visible:ring-offset-0 font-mono uppercase text-base"
                value={codigoInput}
                onChange={e => { setCodigoInput(e.target.value.toUpperCase()); setCodigoError(null) }}
                onKeyDown={e => e.key === 'Enter' && (e.preventDefault(), handleValidarCodigo())}
              />
              <Button
                type="button"
                variant="ghost"
                className="rounded-2xl shrink-0 h-12 px-5 bg-secondary/60 hover:bg-secondary/80 font-semibold"
                onClick={handleValidarCodigo}
                disabled={validandoCodigo || !codigoInput.trim()}
              >
                {validandoCodigo ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Aplicar'}
              </Button>
            </div>
          )}
          {codigoError && <p className="text-xs text-destructive px-1 font-medium">{codigoError}</p>}
        </div>
      )}

      {!isLoadingRestaurante && availablePaymentMethods.length > 0 && (
        <div className="space-y-2 animate-in fade-in">
          <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider px-1">Método de pago</Label>
          <div className="space-y-1.5">
            {availablePaymentMethods.map(m => {
              const selected = metodoPago === m.id
              return (
                <button
                  key={m.id}
                  type="button"
                  className={`w-full flex items-center justify-between px-4 py-3.5 rounded-2xl transition-all duration-200 ${selected ? 'bg-primary/10' : 'bg-secondary/50 hover:bg-secondary/80'}`}
                  onClick={() => setMetodoPago(m.id)}
                >
                  <div className="flex items-center gap-3">
                    {paymentIcon(m)}
                    <span className="text-sm font-semibold">{paymentTitle(m)}</span>
                  </div>
                  {selected && <Check className="w-4 h-4 text-[color:var(--tienda-acento-legible,var(--primary))] shrink-0" />}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )

  const tituloPaso: Record<PasoCheckout, string> = {
    tipo: '¿Cómo lo querés?',
    datos: 'Tus datos',
    ubicacion: tipoPedido === 'delivery' ? 'Dirección de entrega' : 'Retiro',
    domicilio: '¿Casa o departamento?',
    extras: 'Pago y detalles',
  }

  useEffect(() => {
    if (!onTituloChange) return
    if (pedidoHabitual && checkoutData && !estoyEditando) {
      onTituloChange('¿Lo mismo de siempre?')
    } else if (estoyEditando && modo === 'pasos') {
      onTituloChange(tituloPaso[pasos[paso]])
    } else if (checkoutData && !estoyEditando) {
      onTituloChange('Revisá tu pedido')
    } else {
      onTituloChange('Datos de envío')
    }
  }, [onTituloChange, estoyEditando, modo, paso, checkoutData, tipoPedido, pedidoHabitual])

  const descuentoEfectivo = codigoDescuentoId && cuponEnvioGratis ? montoDescuento : (checkoutData?.montoDescuento ?? montoDescuento)
  // El fee guardado puede venir en 0 por el canje de envío gratis: se usa el
  // resuelto localmente para que el total refleje el canje en el momento.
  const feeEfectivo = canjeEnvioActivo ? 0 : feeBase
  const itemsTotalEfectivo = checkoutData?.itemsTotal ? parseFloat(checkoutData.itemsTotal) : itemsTotalNum
  // El canje activo local manda: lo guardado todavía puede no reflejarlo.
  const puntosDescEfectivo = (canjeDescuento && puedeCanjearDescuento ? descuentoPuntosValor : checkoutData?.descuentoPuntos) ?? descuentoPuntosValor
  const totalCalculado = Math.max(0, itemsTotalEfectivo + feeEfectivo - descuentoEfectivo - puntosDescEfectivo)

  const readOnlyHabitual = (
    <div className="space-y-4">
      <div className="space-y-2.5 px-4">
        {itemsResumen.map(item => {
          const varianteMedallon = item.agregados
            ?.map(agregado => etiquetaVarianteMedallon(agregado.nombre))
            .find((etiqueta): etiqueta is 'Doble' | 'Triple' => etiqueta !== null)
          const variantes = [
            item.tieneSelectorMedallon || varianteMedallon ? (varianteMedallon ?? 'Simple') : null,
            item.varianteNombre,
            item.varianteSecundariaNombre,
            ...(item.variantesExtra ?? []).map(v => v.nombre),
          ].filter(Boolean)
          const extras = item.agregados?.filter(agregado => etiquetaVarianteMedallon(agregado.nombre) === null) ?? []
          return (
            <div key={item.id} className="flex items-stretch gap-3 overflow-hidden rounded-2xl bg-secondary/45 pr-4">
              <div className="relative min-h-16 w-20 shrink-0 bg-secondary">
                {item.imagenUrl ? (
                  <img src={item.imagenUrl} alt="" className="absolute inset-0 h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full w-full items-center justify-center"><Store className="w-5 h-5 text-muted-foreground" /></div>
                )}
                <span className="absolute right-1 top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground shadow-sm">
                  {item.cantidad}
                </span>
              </div>
              <div className="flex min-w-0 flex-1 flex-col justify-center py-3">
                <p className="text-sm font-bold leading-snug">{item.productoNombre || item.nombre}</p>
                {variantes.length > 0 && (
                  <p className="mt-1 text-xs leading-snug text-muted-foreground">{variantes.join(' · ')}</p>
                )}
                {extras.length > 0 && (
                  <p className="mt-1 text-xs leading-snug text-muted-foreground">
                    + {extras.map(agregado => agregado.nombre).join(', ')}
                  </p>
                )}
                {(item.ingredientesExcluidosNombres?.length ?? 0) > 0 && (
                  <p className="mt-1 text-xs leading-snug text-muted-foreground">
                    Sin: {item.ingredientesExcluidosNombres!.join(', ')}
                  </p>
                )}
              </div>
              <p className="flex shrink-0 items-center py-3 text-sm font-black tabular-nums">{pesos(parseFloat(item.precio) * item.cantidad)}</p>
            </div>
          )
        })}
      </div>

      <div className="mx-4 rounded-2xl bg-background/40 py-3.5">
        {editandoHabitual ? (
          <div className="space-y-3.5 animate-in fade-in duration-200">
            <div className="grid grid-cols-[1fr_0.9fr] gap-2.5">
              <Input aria-label="Nombre" value={nombre || ''} onChange={event => setNombre(event.target.value)} placeholder="Nombre" className="h-10 rounded-xl border-0 bg-secondary/50" />
              <Input aria-label="Celular" type="tel" value={telefono || ''} onChange={event => setTelefono((event.target.value || '').replace(/\D/g, ''))} placeholder="Celular" className="h-10 rounded-xl border-0 bg-secondary/50" />
            </div>
            {checkoutData?.tipoPedido === 'delivery' && (
              <div className="space-y-2">
                {direccionSoloTexto ? (
                  <Input value={direccion || ''} onChange={event => handleAddressChange(event.target.value, null, null)} placeholder="Dirección de entrega" className="h-10 rounded-xl border-0 bg-secondary/50" />
                ) : (
                  <AddressAutocomplete
                    value={direccion}
                    onChange={handleAddressChange}
                    placeholder="Dirección de entrega"
                    allowedCities={ciudadesSucursales}
                    biasLocations={ubicacionesSucursales}
                  />
                )}
                {renderDireccionesGuardadas(true)}
                {!direccionSoloTexto && (isCheckingZona ? (
                  <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Loader2 className="w-3 h-3 animate-spin" /> Verificando dirección...</p>
                ) : fueraDeZona ? (
                  <p className="text-xs font-semibold text-destructive">Esta dirección está fuera de la zona de delivery.</p>
                ) : envioACoordinar ? (
                  <p className="text-xs text-muted-foreground">{ENVIO_A_COORDINAR}: {ENVIO_A_COORDINAR_VALOR.toLowerCase()} por WhatsApp</p>
                ) : zonaDeliveryFee !== null ? (
                  <p className="text-xs text-muted-foreground">Envío ${deliveryFee.toFixed(0)}{zonaNombre ? ` · ${zonaNombre}` : ''}</p>
                ) : null)}
              </div>
            )}
            {availablePaymentMethods.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {availablePaymentMethods.map(metodo => (
                  <button
                    key={metodo.id}
                    type="button"
                    onClick={() => setMetodoPago(metodo.id)}
                    className={`rounded-xl px-3 py-2 text-xs font-bold transition-colors ${
                      metodoPago === metodo.id
                        ? metodo.id.startsWith('mercadopago')
                          ? 'bg-[#009EE3] text-white'
                          : 'bg-primary text-primary-foreground'
                        : 'bg-secondary/60 text-foreground'
                    }`}
                  >
                    {metodo.id.startsWith('transferencia_automatica') ? 'Transferencia' : paymentTitle(metodo)}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-start gap-3">
              <UserRound className="mt-0.5 h-4 w-4 shrink-0 text-[color:var(--tienda-acento-legible,var(--primary))]" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold leading-tight">{checkoutData?.nombre}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">{checkoutData?.telefono}</p>
              </div>
              <button type="button" onClick={() => setEditandoHabitual(true)} className="rounded-full bg-primary/10 px-2.5 py-1.5 text-xs font-bold text-[color:var(--tienda-acento-legible,var(--primary))]">
                Cambiar
              </button>
            </div>
            {checkoutData?.tipoPedido === 'delivery' && checkoutData.direccion && (
              <div className="flex items-start gap-3 pt-1">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[color:var(--tienda-acento-legible,var(--primary))]" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold leading-snug">{checkoutData.direccion}</p>
                  {(checkoutData.deliveryFee ?? 0) > 0 && (
                    <p className="mt-1 text-xs text-muted-foreground">Envío ${checkoutData.deliveryFee.toFixed(0)}{checkoutData.zonaNombre ? ` · ${checkoutData.zonaNombre}` : ''}</p>
                  )}
                </div>
              </div>
            )}
            {checkoutData?.tipoPedido === 'takeaway' && (
              <div className="flex items-center gap-3 pt-1">
                <Store className="h-4 w-4 shrink-0 text-[color:var(--tienda-acento-legible,var(--primary))]" />
                <p className="text-sm font-semibold">Retirás en el local</p>
              </div>
            )}
            {descuentoEfectivo > 0 && (
              <div className="flex items-center gap-3 pt-1 text-emerald-600 dark:text-emerald-400">
                <Tag className="h-4 w-4 shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold leading-snug">
                    Descuento aplicado: -${descuentoEfectivo.toFixed(2)}
                  </p>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )

  const readOnly = (
    <div className="space-y-3">
      <div className="flex items-center justify-between px-1">
        <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Datos guardados</span>
        <button type="button" onClick={handleIniciarEdicion} className="flex items-center gap-1.5 text-sm font-semibold text-[color:var(--tienda-acento-legible,var(--primary))]">
          <Pencil className="w-3.5 h-3.5" />
          Editar
        </button>
      </div>
      <div className="bg-secondary/60 rounded-[22px] overflow-hidden">
        <div className="px-4 py-3.5">
          <p className="text-xs text-muted-foreground mb-0.5">Tipo</p>
          <p className="text-sm font-semibold">{checkoutData?.tipoPedido === 'delivery' ? 'Delivery' : 'Take Away'}</p>
        </div>
        <div className="mx-4 border-t border-dashed border-border" />
        <div className="px-4 py-3.5">
          <p className="text-xs text-muted-foreground mb-0.5">Nombre</p>
          <p className="text-sm font-semibold">{checkoutData?.nombre}</p>
        </div>
        {checkoutData?.telefono?.trim() && (
          <>
            <div className="mx-4 border-t border-dashed border-border" />
            <div className="px-4 py-3.5">
              <p className="text-xs text-muted-foreground mb-0.5">Celular</p>
              <p className="text-sm font-semibold">{checkoutData.telefono}</p>
            </div>
          </>
        )}
        {checkoutData?.tipoPedido === 'delivery' && checkoutData.direccion && (
          <>
            <div className="mx-4 border-t border-dashed border-border" />
            <div className="px-4 py-3.5">
              <p className="text-xs text-muted-foreground mb-0.5">Dirección</p>
              <p className="text-sm font-semibold">{checkoutData.direccion}</p>
              {checkoutData.tipoDomicilio && (
                <p className="text-xs text-muted-foreground capitalize mt-0.5">{checkoutData.tipoDomicilio}</p>
              )}
              {(checkoutData.deliveryFee ?? 0) > 0 && (
                <p className="text-xs text-muted-foreground mt-0.5">
                  Envío: ${checkoutData.deliveryFee.toFixed(0)}{checkoutData.zonaNombre ? ` · ${checkoutData.zonaNombre}` : ''}
                </p>
              )}
            </div>
          </>
        )}
        {checkoutData?.metodoPago && (
          <>
            <div className="mx-4 border-t border-dashed border-border" />
            <div className="px-4 py-3.5">
              <p className="text-xs text-muted-foreground mb-0.5">Método de pago</p>
              <p className="text-sm font-semibold capitalize">{(checkoutData.metodoPago || '').replace(/_/g, ' ')}</p>
            </div>
          </>
        )}
        {checkoutData?.horarioProgramado && (
          <>
            <div className="mx-4 border-t border-dashed border-border" />
            <div className="px-4 py-3.5 flex items-center gap-2">
              <Clock className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
              <p className="text-sm">Programado para las <span className="font-semibold">{checkoutData.horarioProgramado}</span></p>
            </div>
          </>
        )}
        {descuentoEfectivo > 0 && (
          <>
            <div className="mx-4 border-t border-dashed border-border" />
            <div className="px-4 py-3.5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Tag className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <div>
                  <p className="text-xs text-muted-foreground">Descuento aplicado</p>
                  <p className="text-sm font-bold text-emerald-600 dark:text-emerald-400">
                    -${descuentoEfectivo.toFixed(2)}
                  </p>
                </div>
              </div>
            </div>
          </>
        )}
        {checkoutData?.notas && (
          <>
            <div className="mx-4 border-t border-dashed border-border" />
            <div className="px-4 py-3.5">
              <p className="text-xs text-muted-foreground mb-0.5">Notas</p>
              <p className="text-sm text-muted-foreground line-clamp-2">{checkoutData.notas}</p>
            </div>
          </>
        )}
      </div>
    </div>
  )

  const totalSummary = (
    <div className="bg-secondary/60 rounded-[22px] px-4 py-4 space-y-2.5">
      <div className="flex justify-between text-sm">
        <span className="text-muted-foreground">Subtotal · {totalItems} items <span className="sr-only">con variantes seleccionadas incluidas</span></span>
        <span className="font-semibold tabular-nums">{pesos(itemsTotal)}</span>
      </div>
      {tipoPedido === 'delivery' && feeBase > 0 && (
        <div className="flex justify-between text-sm">
          <span className="text-muted-foreground">Delivery</span>
          <span className="font-semibold tabular-nums">{pesos(feeBase)}</span>
        </div>
      )}
      {tipoPedido === 'delivery' && envioACoordinar && (
        <div className="flex justify-between text-sm">
          <span className="text-muted-foreground">Delivery</span>
          <span className="font-semibold">{ENVIO_A_COORDINAR_VALOR}</span>
        </div>
      )}
      {tipoPedido === 'delivery' && feeBase === 0 && envioCobraCadeteria && !envioACoordinar && (
        <div className="flex justify-between text-sm">
          <span className="text-muted-foreground">Delivery</span>
          <span className="font-semibold">{ENVIO_SE_PAGA_AL_CADETE}</span>
        </div>
      )}
      {canjeEnvioActivo && feeBase > 0 && (
        <div className="flex justify-between text-sm text-amber-600 dark:text-amber-400">
          <span className="flex items-center gap-1.5"><Sparkles className="w-3.5 h-3.5" /> Envío gratis (Canje)</span>
          <span className="font-semibold tabular-nums">-{pesos(feeBase)}</span>
        </div>
      )}
      {puntosDescEfectivo > 0 && (
        <div className="flex justify-between text-sm text-amber-600 dark:text-amber-400">
          <span className="flex items-center gap-1.5"><Sparkles className="w-3.5 h-3.5" /> Descuento por puntos</span>
          <span className="font-semibold tabular-nums">-{pesos(puntosDescEfectivo)}</span>
        </div>
      )}
      {descuentoEfectivo > 0 && (
        <div className="flex justify-between text-sm text-emerald-600 dark:text-emerald-400 font-medium">
          <span className="flex items-center gap-1.5"><Tag className="w-3.5 h-3.5" /> Descuento</span>
          <span className="font-semibold tabular-nums">-{pesos(descuentoEfectivo)}</span>
        </div>
      )}
      <div className="flex justify-between items-baseline border-t border-dashed border-border pt-3 text-base font-bold">
        <span>Total</span>
        <span className="tabular-nums">{pesos(totalCalculado)}</span>
      </div>
    </div>
  )

  const accionDisabled = tipoPedido === 'delivery' && (fueraDeZona || (isCheckingZona && (modo === 'completo' || pasos[paso] === 'ubicacion')))

  let footerButton: React.ReactNode
  if (pedidoHabitual && editandoHabitual) {
    footerButton = (
      <Button className="w-full h-14 rounded-full font-semibold text-base" onClick={guardarCambiosHabituales} disabled={submittingOrder || isCheckingZona || fueraDeZona}>
        Guardar cambios
      </Button>
    )
  } else if (alguienEditando) {
    footerButton = (
      <Button disabled className="w-full h-14 rounded-full font-semibold text-base">
        <Loader2 className="w-4 h-4 mr-2 animate-spin" />
        {editSemaphore?.clienteNombre} está editando...
      </Button>
    )
  } else if (estoyEditando) {
    const esUltimo = modo === 'pasos' ? paso === pasos.length - 1 : true
    footerButton = (
      <Button
        className={`w-full h-14 rounded-full font-semibold text-base ${enviarPedidoWhatsapp && esUltimo ? 'bg-green-600 hover:bg-green-700 text-white' : ''}`}
        onClick={modo === 'pasos' ? handleSiguiente : handleGuardarEdicion}
        disabled={accionDisabled || submittingOrder}
      >
        {enviarPedidoWhatsapp && esUltimo && <MessageCircle className="w-5 h-5 mr-2" />}
        {modo === 'pasos' && !esUltimo ? 'Siguiente' : (labelGuardar || 'Guardar datos')}
      </Button>
    )
  } else if (checkoutData) {
    footerButton = datosCompletos ? (
      <Button disabled={submittingOrder} className={`w-full h-14 rounded-full font-semibold text-base ${
        enviarPedidoWhatsapp
          ? 'bg-green-600 hover:bg-green-700 text-white'
          : pedidoHabitual && checkoutData.metodoPago?.startsWith('mercadopago')
            ? 'bg-[#009EE3] text-white hover:bg-[#008DCC]'
            : ''
      }`} onClick={handleConfirmarPedido}>
        {submittingOrder ? <Loader2 className="w-5 h-5 mr-2 animate-spin" /> : enviarPedidoWhatsapp && <MessageCircle className="w-5 h-5 mr-2" />}
        {submittingOrder ? 'Enviando pedido...' : enviarPedidoWhatsapp ? 'Enviar pedido al WhatsApp' : (labelConfirmar || 'Confirmar Pedido')}
      </Button>
    ) : (
      <Button
        className="w-full h-14 rounded-full font-semibold text-base"
        onClick={() => (pedidoHabitual ? setEditandoHabitual(true) : handleIniciarEdicion())}
      >
        <Pencil className="w-4 h-4 mr-2" />
        {tipoPedido === 'delivery' ? 'Completar datos de envío' : 'Completar datos'}
      </Button>
    )
  } else {
    footerButton = (
      <Button className="w-full h-14 rounded-full font-semibold text-base" onClick={handleIniciarEdicion}>
        <Pencil className="w-4 h-4 mr-2" />
        Completar datos de envío
      </Button>
    )
  }

  const compacto = modo === 'pasos'

  return (
    <div className={`flex flex-col ${compacto ? '' : 'flex-1 min-h-0'}`}>
      {!pedidoHabitual && <div className="shrink-0 flex items-center gap-3 px-5 pt-3 pb-1 lg:w-full lg:max-w-md lg:mx-auto">
        <button
          type="button"
          onClick={handleAtras}
          className="w-9 h-9 flex items-center justify-center rounded-full hover:bg-secondary transition-colors shrink-0"
          aria-label="Atrás"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>
        {estoyEditando && modo === 'pasos' ? (
          <>
            <div className="flex-1 flex items-center gap-1.5">
              {pasos.map((_, i) => (
                <div
                  key={i}
                  className={`h-1.5 rounded-full flex-1 transition-all duration-300 ${i <= paso ? 'bg-foreground' : 'bg-secondary'}`}
                />
              ))}
            </div>
            <span className="text-xs font-semibold text-muted-foreground shrink-0">{paso + 1}/{pasos.length}</span>
          </>
        ) : (
          <span className="text-sm font-semibold text-muted-foreground">
            {estoyEditando ? 'Datos de envío' : checkoutData ? 'Revisá tu pedido' : 'Datos de envío'}
          </span>
        )}
      </div>}

      <div className={`lg:w-full lg:max-w-md lg:mx-auto ${compacto ? 'px-5 py-4 space-y-5' : 'flex-1 overflow-y-auto px-5 py-4 space-y-5 min-h-0'}`}>
        {alguienEditando && (
          <div className="flex items-center gap-2.5 px-4 py-3 bg-secondary/60 rounded-2xl">
            <Loader2 className="w-4 h-4 animate-spin text-muted-foreground shrink-0" />
            <span className="text-sm font-medium text-muted-foreground">
              {editSemaphore?.clienteNombre} está editando
            </span>
          </div>
        )}

        {estoyEditando && !alguienEditando && (
          modo === 'completo' ? (
            <>
              {secTipo}
              {secDatos}
              {secUbicacion}
              {tipoPedido === 'delivery' && secDomicilio}
              {secExtras}
              {totalSummary}
            </>
          ) : (
            <>
              {pasos[paso] === 'tipo' && secTipo}
              {pasos[paso] === 'datos' && secDatos}
              {pasos[paso] === 'ubicacion' && secUbicacion}
              {pasos[paso] === 'domicilio' && secDomicilio}
              {pasos[paso] === 'extras' && secExtras}
            </>
          )
        )}

        {checkoutData && !estoyEditando && !alguienEditando && (
          <>
            {pedidoHabitual ? readOnlyHabitual : readOnly}
            {!pedidoHabitual && canjesPuntosEnRevision && secPuntos}
            {!pedidoHabitual && totalSummary}
          </>
        )}

        {!checkoutData && !estoyEditando && !alguienEditando && (
          <div className="flex flex-col items-center justify-center text-center gap-2 py-10 text-muted-foreground">
            <Loader2 className="w-5 h-5 animate-spin" />
            <span className="text-sm">Cargando datos de envío...</span>
          </div>
        )}
      </div>

      <div className={`${pedidoHabitual ? 'px-9' : 'px-5'} pb-5 pt-4 bg-background space-y-3 lg:w-full lg:max-w-md lg:mx-auto ${compacto ? 'sticky bottom-0 z-10' : 'shrink-0'}`}>
        {descuentoEfectivo > 0 && (
          <div className="flex justify-between items-center text-sm font-semibold text-emerald-600 dark:text-emerald-400">
            <span>Descuento aplicado</span>
            <span className="tabular-nums">-{pesos(descuentoEfectivo)}</span>
          </div>
        )}
        <div className="flex justify-between items-baseline">
          <span className="text-sm text-muted-foreground">Total</span>
          <span className="tienda-display text-[30px] leading-none tracking-tight tabular-nums">{pesos(totalCalculado)}</span>
        </div>
        {footerButton}
        {pedidoHabitual && checkoutData && !estoyEditando && (
          <button type="button" onClick={editandoHabitual ? () => setEditandoHabitual(false) : onVolverCarrito} className="w-full py-1 text-sm font-semibold text-muted-foreground hover:text-foreground transition-colors">
            {editandoHabitual ? 'Cancelar' : 'No, quiero pedir otra cosa'}
          </button>
        )}
      </div>
    </div>
  )
}
