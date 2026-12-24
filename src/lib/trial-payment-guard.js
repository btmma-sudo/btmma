// A grant covers a single registration. Check the same live record again
// before returning a payment link, including an existing Stripe session.
export async function unpaidTrialContact(env,recordId) {
  if (!env.AIRTABLE_API_TOKEN || !env.AIRTABLE_BASE_ID || !/^rec[a-zA-Z0-9]{14}$/.test(recordId)) return null;
  try {
    const url = "https://api.airtable.com/v0/" + encodeURIComponent(env.AIRTABLE_BASE_ID) +
      "/tblZCXEuRKXiPZlc7/" + encodeURIComponent(recordId);
    const response = await fetch(url, {headers:{Authorization:"Bearer "+env.AIRTABLE_API_TOKEN},cache:"no-store"});
    if (!response.ok) return null;
    const record = await response.json();
    const fields = record.fields;
    if (record.id !== recordId || !fields || !fields["Student Name"] || !fields["Student Date of Birth"] ||
        fields["$29 Trail Used"] || fields["$29 Trial Used"] ||
        (fields["Payment Status"] && fields["Payment Status"] !== "Unpaid") ||
        /(?:Cash App direct payment selected:|Zelle direct )/.test(String(fields["Additional Notes"] || ""))) return null;
    return fields;
  } catch { return null; }
}
