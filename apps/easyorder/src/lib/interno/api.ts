import type { AgentParam } from "../agent-params";
import type { ApiResult } from "../api";
import type { ApiErrorBody } from "../types";
import type {
  ChannelBody,
  ChannelInfo,
  ChannelSaved,
  CodeSettingsBody,
  CodeSettingsInfo,
  CreatedRestaurant,
  MenuImportSummary,
  ModuleChangeBody,
  ModuleSaved,
  NewRestaurantBody,
  PaymentSaved,
  PlanSaved,
  PlatformMe,
  PlatformSettings,
  PlatformTeam,
  RestaurantDetail,
  RestaurantRow,
  RoleBody,
  RolesInfo,
  SignupSettings,
  SupportLogInfo,
  TemplatesInfo,
  TrialAction,
  TrialConverted,
  TrialList,
  TrialRow,
  UnusedAccounts,
} from "./types";

/** Cliente de la API `/plataforma/*`. Cada llamada lleva el token de la sesión de Supabase. */
export function createPlatformApi(baseUrl: string, getToken: () => Promise<string | null>) {
  const base = `${baseUrl.replace(/\/$/, "")}/plataforma`;

  async function request<T>(path: string, init: RequestInit = {}): Promise<ApiResult<T>> {
    const token = await getToken();
    if (!token) return { ok: false, status: 401, body: null };
    let response: Response;
    try {
      response = await fetch(`${base}${path}`, {
        ...init,
        cache: "no-store",
        headers: {
          ...(init.body ? { "Content-Type": "application/json" } : {}),
          Authorization: `Bearer ${token}`,
        },
      });
    } catch {
      return { ok: false, status: 0, body: null };
    }
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      return { ok: false, status: response.status, body: (body as ApiErrorBody | null) ?? null };
    }
    return { ok: true, data: body as T };
  }

  const put = <T>(path: string, body: unknown) =>
    request<T>(path, { method: "PUT", body: JSON.stringify(body) });

  return {
    me: () => request<PlatformMe>("/yo"),
    restaurants: (q: string) =>
      request<{
        restaurantes: RestaurantRow[];
        planes: { code: string; nombre: string }[];
      }>(`/restaurantes${q.trim() ? `?${new URLSearchParams({ q: q.trim() })}` : ""}`),
    restaurant: (id: number) => request<RestaurantDetail>(`/restaurantes/${id}`),
    createRestaurant: (body: NewRestaurantBody) =>
      request<CreatedRestaurant>("/restaurantes", { method: "POST", body: JSON.stringify(body) }),
    deleteRestaurant: (id: number, confirmar: string) =>
      request<{
        id: number;
        eliminado: boolean;
        pedidos: number;
        miembros: number;
        cuentas_sin_uso: { user_id: string; email: string | null }[];
      }>(`/restaurantes/${id}`, { method: "DELETE", body: JSON.stringify({ confirmar }) }),
    purgeOrders: (
      id: number,
      body: {
        confirmar: string;
        antes_de?: string;
        carritos: boolean;
        derivaciones: boolean;
        conversaciones: boolean;
      },
    ) =>
      request<{
        id: number;
        pedidos: number;
        carritos: number;
        derivaciones: number;
        conversaciones: number;
      }>(`/restaurantes/${id}/purgar-pedidos`, { method: "POST", body: JSON.stringify(body) }),
    roles: (id: number) => request<RolesInfo>(`/restaurantes/${id}/roles`),
    createRole: (id: number, body: RoleBody) =>
      request<{ id: number }>(`/restaurantes/${id}/roles`, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    updateRole: (id: number, roleId: number, body: RoleBody) =>
      put<{ id: number; miembros_afectados: number }>(`/restaurantes/${id}/roles/${roleId}`, body),
    deleteRole: (id: number, roleId: number) =>
      request<{ id: number }>(`/restaurantes/${id}/roles/${roleId}`, { method: "DELETE" }),
    importMenu: (id: number, texto: string, simulate: boolean) =>
      request<MenuImportSummary>(
        `/restaurantes/${id}/carta/importar${simulate ? "?simular=1" : ""}`,
        { method: "POST", body: JSON.stringify({ texto }) },
      ),
    enterSupport: (id: number, motivo: string) =>
      request<{ slug: string; expira_en: string; minutos: number }>(`/restaurantes/${id}/soporte`, {
        method: "POST",
        body: JSON.stringify({ motivo }),
      }),
    leaveSupport: (id: number) =>
      request<{ ok: boolean }>(`/restaurantes/${id}/soporte`, { method: "DELETE" }),
    supportLog: (id: number) => request<SupportLogInfo>(`/restaurantes/${id}/registro`),
    setSupportLogVisible: (id: number, visible: boolean) =>
      put<{ visible_al_restaurante: boolean }>(`/restaurantes/${id}/registro-soporte`, { visible }),
    team: () => request<PlatformTeam>("/equipo"),
    addTeamMember: (email: string, rol: "admin" | "soporte") =>
      request<{ user_id: string }>("/equipo", {
        method: "POST",
        body: JSON.stringify({ email, rol }),
      }),
    changeTeamMember: (userId: string, change: { rol?: "admin" | "soporte"; activo?: boolean }) =>
      put<{ user_id: string }>(`/equipo/${userId}`, change),
    unusedAccounts: (recent = false) =>
      request<UnusedAccounts>(`/cuentas-sin-uso${recent ? "?recientes=1" : ""}`),
    deleteAccount: (userId: string) =>
      request<{ eliminada: boolean }>(`/cuentas/${userId}`, { method: "DELETE" }),
    agentTemplate: () =>
      request<{
        plantilla: string;
        restaurantes_con_agente: number;
        parametros: AgentParam[];
      }>("/agente/plantilla"),
    saveAgentTemplate: (valores: Record<string, unknown>) =>
      put<{ ok: boolean }>("/agente/plantilla", { valores }),
    restaurantAgent: (id: number) =>
      request<{
        agente_contratado: boolean;
        premium_contratado: boolean;
        parametros: AgentParam[];
      }>(`/restaurantes/${id}/agente`),
    saveRestaurantAgent: (id: number, valores: Record<string, unknown>) =>
      put<{ ok: boolean }>(`/restaurantes/${id}/agente`, { valores }),
    restaurantChannel: (id: number) => request<ChannelInfo>(`/restaurantes/${id}/canal`),
    saveChannel: (id: number, body: ChannelBody) =>
      put<ChannelSaved>(`/restaurantes/${id}/canal`, body),
    deleteChannel: (id: number, canalId: number) =>
      request<{ eliminado: boolean }>(`/restaurantes/${id}/canal/${canalId}`, {
        method: "DELETE",
      }),
    templates: () => request<TemplatesInfo>("/plantillas"),
    createTemplate: (body: RoleBody) =>
      request<{ id: number }>("/plantillas", { method: "POST", body: JSON.stringify(body) }),
    updateTemplate: (id: number, body: RoleBody) =>
      put<{ id: number; miembros_afectados: number }>(`/plantillas/${id}`, body),
    deleteTemplate: (id: number) =>
      request<{ id: number }>(`/plantillas/${id}`, { method: "DELETE" }),
    changePlan: (id: number, plan: string) => put<PlanSaved>(`/restaurantes/${id}/plan`, { plan }),
    changeModule: (id: number, code: string, change: ModuleChangeBody) =>
      put<ModuleSaved>(`/restaurantes/${id}/modulos/${encodeURIComponent(code)}`, change),
    changePaymentMethods: (id: number, metodos: readonly string[] | null) =>
      put<PaymentSaved>(`/restaurantes/${id}/metodos-pago`, { metodos }),
    changeCodeSettings: (id: number, body: CodeSettingsBody) =>
      put<CodeSettingsInfo>(`/restaurantes/${id}/antifraude-codigo`, body),
    trials: () => request<TrialList>("/pruebas"),
    trialAction: (id: number, action: TrialAction) =>
      put<{ prueba: TrialRow | null }>(`/pruebas/${id}`, action),
    convertTrial: (id: number, plan: string) =>
      request<TrialConverted>(`/pruebas/${id}/convertir`, {
        method: "POST",
        body: JSON.stringify({ plan }),
      }),
    signupSettings: () => request<PlatformSettings>("/config"),
    saveSignupSettings: (values: Partial<SignupSettings>) =>
      put<PlatformSettings>("/config", values),
  };
}

export type PlatformApi = ReturnType<typeof createPlatformApi>;
