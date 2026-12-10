import { MODULE, type ModuleCode } from "./modules";

/**
 * Catálogo de permisos. Cada permiso pertenece a un módulo: si el módulo no está activo para el
 * restaurante, el permiso no sirve aunque el rol lo tenga.
 */
export const PERMISSION = {
  OrdersView: "orders.view",
  OrdersCreate: "orders.create",
  OrdersUpdate: "orders.update",
  OrdersChangeStatus: "orders.change_status",
  OrdersCancel: "orders.cancel",
  OrdersExport: "orders.export",
  /** Ver la caja: turno abierto, movimientos y cierres anteriores (sin valor fiscal). */
  CashView: "cash.view",
  /** Abrir turno y anotar entradas y salidas de efectivo. */
  CashOperate: "cash.operate",
  /** Cerrar la caja (turno, día o pedidos digitales). El cierre no se puede deshacer. */
  CashClose: "cash.close",
  MenuView: "menu.view",
  MenuCreate: "menu.create",
  MenuUpdate: "menu.update",
  MenuDelete: "menu.delete",
  SettingsView: "settings.view",
  SettingsUpdate: "settings.update",
  TeamView: "team.view",
  TeamManage: "team.manage",
  DeliveryView: "delivery.view",
  DeliveryManage: "delivery.manage",
  CustomersView: "customers.view",
  CustomersExport: "customers.export",
  /** Borrar (anonimizar) los datos personales de un cliente que lo pide. */
  CustomersDelete: "customers.delete",
  /** Bloquear y desbloquear el teléfono de un cliente (no puede pedir por la web). */
  CustomersBlock: "customers.block",
  TablesView: "tables.view",
  TablesManage: "tables.manage",
  AnalyticsView: "analytics.view",
  NewsManage: "news.manage",
  ConversationsView: "conversations.view",
  ConversationsReply: "conversations.reply",
  AgentConfigure: "agent.configure",
  /** Ver las derivaciones a una persona que hace el agente de WhatsApp. */
  AgentHandoffsView: "agent.handoffs.view",
  /** Atender esas derivaciones y reanudar al agente en esa conversación. */
  AgentHandoffsManage: "agent.handoffs.manage",
  /** Asignar pedidos de reparto a un repartidor. */
  DeliveryAssign: "delivery.assign",
  /** Ver y entregar solo los repartos asignados a uno mismo (rol Repartidor). */
  OrdersDeliverAssigned: "orders.deliver_assigned",
  /** Atajo «Ver carta online» del panel (la carta pública sigue siendo abierta). */
  StorefrontView: "storefront.view",
  /** Atajo «Ayuda» del panel (el centro de ayuda sigue siendo abierto). */
  HelpView: "help.view",
} as const;

export type PermissionCode = (typeof PERMISSION)[keyof typeof PERMISSION];

export const PERMISSION_MODULE: Readonly<Record<PermissionCode, ModuleCode>> = {
  [PERMISSION.OrdersView]: MODULE.Orders,
  [PERMISSION.OrdersCreate]: MODULE.Orders,
  [PERMISSION.OrdersUpdate]: MODULE.Orders,
  [PERMISSION.OrdersChangeStatus]: MODULE.Orders,
  [PERMISSION.OrdersCancel]: MODULE.Orders,
  [PERMISSION.OrdersExport]: MODULE.Orders,
  [PERMISSION.CashView]: MODULE.Orders,
  [PERMISSION.CashOperate]: MODULE.Orders,
  [PERMISSION.CashClose]: MODULE.Orders,
  [PERMISSION.MenuView]: MODULE.Menu,
  [PERMISSION.MenuCreate]: MODULE.Menu,
  [PERMISSION.MenuUpdate]: MODULE.Menu,
  [PERMISSION.MenuDelete]: MODULE.Menu,
  [PERMISSION.SettingsView]: MODULE.Settings,
  [PERMISSION.SettingsUpdate]: MODULE.Settings,
  [PERMISSION.TeamView]: MODULE.Team,
  [PERMISSION.TeamManage]: MODULE.Team,
  [PERMISSION.DeliveryView]: MODULE.Delivery,
  [PERMISSION.DeliveryManage]: MODULE.Delivery,
  [PERMISSION.CustomersView]: MODULE.Customers,
  [PERMISSION.CustomersExport]: MODULE.Customers,
  [PERMISSION.CustomersDelete]: MODULE.Customers,
  [PERMISSION.CustomersBlock]: MODULE.Customers,
  [PERMISSION.TablesView]: MODULE.Tables,
  [PERMISSION.TablesManage]: MODULE.Tables,
  [PERMISSION.AnalyticsView]: MODULE.Analytics,
  [PERMISSION.NewsManage]: MODULE.NewsAndReviews,
  [PERMISSION.ConversationsView]: MODULE.WhatsappChannel,
  [PERMISSION.ConversationsReply]: MODULE.WhatsappChannel,
  [PERMISSION.AgentConfigure]: MODULE.WhatsappAgent,
  [PERMISSION.AgentHandoffsView]: MODULE.WhatsappAgent,
  [PERMISSION.AgentHandoffsManage]: MODULE.WhatsappAgent,
  [PERMISSION.DeliveryAssign]: MODULE.Delivery,
  [PERMISSION.OrdersDeliverAssigned]: MODULE.Delivery,
  [PERMISSION.StorefrontView]: MODULE.Menu,
  [PERMISSION.HelpView]: MODULE.Settings,
};

/** Nombre de cada permiso para el editor de roles del panel. */
export const PERMISSION_LABEL: Readonly<Record<PermissionCode, string>> = {
  [PERMISSION.OrdersView]: "Ver pedidos",
  [PERMISSION.OrdersCreate]: "Crear pedidos (teléfono, mostrador, mesa)",
  [PERMISSION.OrdersUpdate]: "Confirmar cobros",
  [PERMISSION.OrdersChangeStatus]: "Cambiar el estado de los pedidos",
  [PERMISSION.OrdersCancel]: "Cancelar pedidos",
  [PERMISSION.OrdersExport]: "Exportar pedidos",
  [PERMISSION.CashView]: "Ver la caja y los cierres",
  [PERMISSION.CashOperate]: "Abrir turno y anotar entradas y salidas de caja",
  [PERMISSION.CashClose]: "Cerrar la caja (cierre operativo)",
  [PERMISSION.MenuView]: "Ver la carta",
  [PERMISSION.MenuCreate]: "Añadir productos y categorías",
  [PERMISSION.MenuUpdate]: "Editar la carta y agotados",
  [PERMISSION.MenuDelete]: "Borrar de la carta",
  [PERMISSION.SettingsView]: "Ver ajustes",
  [PERMISSION.SettingsUpdate]: "Cambiar ajustes, horario y apertura",
  [PERMISSION.TeamView]: "Ver el equipo",
  [PERMISSION.TeamManage]: "Invitar, cambiar roles y quitar acceso",
  [PERMISSION.DeliveryView]: "Ver zonas de reparto",
  [PERMISSION.DeliveryManage]: "Editar zonas y tarifas de reparto",
  [PERMISSION.DeliveryAssign]: "Asignar repartos a repartidores",
  [PERMISSION.OrdersDeliverAssigned]: "Ver y entregar sus repartos asignados",
  [PERMISSION.CustomersView]: "Ver clientes",
  [PERMISSION.CustomersExport]: "Exportar clientes",
  [PERMISSION.CustomersDelete]: "Borrar los datos de un cliente",
  [PERMISSION.CustomersBlock]: "Bloquear y desbloquear clientes",
  [PERMISSION.TablesView]: "Ver mesas",
  [PERMISSION.TablesManage]: "Ocupar, liberar y configurar mesas y meseros",
  [PERMISSION.AnalyticsView]: "Ver estadísticas",
  [PERMISSION.NewsManage]: "Novedades y reseñas",
  [PERMISSION.ConversationsView]: "Ver conversaciones de WhatsApp",
  [PERMISSION.ConversationsReply]: "Responder conversaciones de WhatsApp",
  [PERMISSION.AgentConfigure]: "Configurar el agente de WhatsApp",
  [PERMISSION.AgentHandoffsView]: "Ver las derivaciones del agente",
  [PERMISSION.AgentHandoffsManage]: "Atender derivaciones del agente (y reanudarlo)",
  [PERMISSION.StorefrontView]: "Ver carta online (enlace del panel)",
  [PERMISSION.HelpView]: "Ver la ayuda (enlace del panel)",
};

export const ALL_PERMISSIONS = Object.values(PERMISSION) as readonly PermissionCode[];

/** Plantillas de rol. En el MVP solo el panel de Konnecttia crea o modifica roles. */
export const ROLE_TEMPLATE = {
  Owner: "owner",
  Manager: "manager",
  Staff: "staff",
  Viewer: "viewer",
  /** Atiende mesas: toma pedidos, los avanza y ocupa o libera mesas. */
  Waiter: "waiter",
  /** Reparte: solo ve y entrega los pedidos que tiene asignados. */
  Driver: "driver",
} as const;

export type RoleTemplateCode = (typeof ROLE_TEMPLATE)[keyof typeof ROLE_TEMPLATE];

/** Enlaces del pie del panel: todas las plantillas los traen, así nadie los pierde al migrar. */
const PANEL_LINKS: readonly PermissionCode[] = [PERMISSION.StorefrontView, PERMISSION.HelpView];

const STAFF_PERMISSIONS: readonly PermissionCode[] = [
  PERMISSION.OrdersView,
  PERMISSION.OrdersCreate,
  PERMISSION.OrdersChangeStatus,
  PERMISSION.MenuView,
  PERMISSION.DeliveryView,
  PERMISSION.DeliveryAssign,
  PERMISSION.CustomersView,
  PERMISSION.CashView,
  PERMISSION.CashOperate,
  PERMISSION.TablesView,
  PERMISSION.TablesManage,
  PERMISSION.ConversationsView,
  PERMISSION.ConversationsReply,
  PERMISSION.AgentHandoffsView,
  PERMISSION.AgentHandoffsManage,
  ...PANEL_LINKS,
];

export const ROLE_TEMPLATE_PERMISSIONS: Readonly<
  Record<RoleTemplateCode, readonly PermissionCode[]>
> = {
  [ROLE_TEMPLATE.Owner]: ALL_PERMISSIONS,
  [ROLE_TEMPLATE.Manager]: ALL_PERMISSIONS.filter(
    (permission) =>
      permission !== PERMISSION.TeamManage && permission !== PERMISSION.AgentConfigure,
  ),
  [ROLE_TEMPLATE.Staff]: STAFF_PERMISSIONS,
  [ROLE_TEMPLATE.Viewer]: [
    PERMISSION.OrdersView,
    PERMISSION.MenuView,
    PERMISSION.DeliveryView,
    PERMISSION.TablesView,
    ...PANEL_LINKS,
  ],
  [ROLE_TEMPLATE.Waiter]: [
    PERMISSION.OrdersView,
    PERMISSION.OrdersCreate,
    PERMISSION.OrdersChangeStatus,
    PERMISSION.MenuView,
    PERMISSION.TablesView,
    PERMISSION.TablesManage,
    ...PANEL_LINKS,
  ],
  [ROLE_TEMPLATE.Driver]: [
    PERMISSION.DeliveryView,
    PERMISSION.OrdersDeliverAssigned,
    ...PANEL_LINKS,
  ],
};
