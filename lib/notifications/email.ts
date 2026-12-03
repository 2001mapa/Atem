export interface EmailNotificationConfigStatus {
  configured: boolean;
  provider: string | null;
  label: string;
  missingVars: string[];
}

export interface EmailMessagePayload {
  to: string;
  subject: string;
  text: string;
}

export interface EmailSendResult {
  sent: boolean;
  skipped: boolean;
  reason: string | null;
}

/**
 * Inspecciona las variables de entorno en servidor sin exponer credenciales.
 * Variables previstas: EMAIL_PROVIDER, EMAIL_API_KEY, EMAIL_FROM.
 */
export function getEmailNotificationStatus(
  env: Record<string, string | undefined> = process.env
): EmailNotificationConfigStatus {
  const provider = env.EMAIL_PROVIDER?.trim() || "";
  const apiKey = env.EMAIL_API_KEY?.trim() || "";
  const from = env.EMAIL_FROM?.trim() || "";

  const missingVars: string[] = [];
  if (!provider) missingVars.push("EMAIL_PROVIDER");
  if (!apiKey) missingVars.push("EMAIL_API_KEY");
  if (!from) missingVars.push("EMAIL_FROM");

  if (missingVars.length > 0) {
    return {
      configured: false,
      provider: null,
      label: "Correo automático no configurado",
      missingVars,
    };
  }

  return {
    configured: true,
    provider,
    label: `Correo configurado (${provider})`,
    missingVars: [],
  };
}

/**
 * Interfaz desacoplada para futuros envíos de correo.
 * Si faltan credenciales, no lanza error ni registra falsos envíos.
 */
export async function sendOptionalEmail(
  _payload: EmailMessagePayload,
  env: Record<string, string | undefined> = process.env
): Promise<EmailSendResult> {
  const status = getEmailNotificationStatus(env);
  if (!status.configured) {
    return {
      sent: false,
      skipped: true,
      reason: "EMAIL_NOT_CONFIGURED",
    };
  }

  // Adaptador de proveedor pendiente de conectar cuando se habilite el proveedor elegido.
  return {
    sent: false,
    skipped: true,
    reason: "EMAIL_ADAPTER_NOT_ENABLED",
  };
}
