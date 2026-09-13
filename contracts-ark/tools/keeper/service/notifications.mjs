/** Opt-in operator-owned alert endpoint. No channel/credentials are supplied by
 * the repository. Detection is durable even when notification transport fails. */
export function webhookDelivery(endpoint, secret) {
  const url = new URL(endpoint);
  if (url.protocol !== "https:")
    throw new Error("Notification endpoint must use HTTPS");
  if (!secret || secret.length < 32)
    throw new Error("Notification authentication required");
  return async (alert) => {
    const r = await fetch(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${secret}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(alert),
      signal: AbortSignal.timeout(10000),
      redirect: "error",
    });
    if (!r.ok) throw new Error("Notification delivery unavailable");
  };
}
