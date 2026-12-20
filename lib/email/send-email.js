import { Resend } from "resend";

// Deliberately NOT a "use server" module: callers pass a recipient from our own database.
export async function sendEmail({ to, subject, react, text }) {
  const apiKey = process.env.RESEND_API_KEY;
  const from =
    process.env.EMAIL_FROM ||
    (process.env.NODE_ENV === "production" ? null : "Wolverine AI <onboarding@resend.dev>");

  if (!apiKey) return { success: false, error: "Email provider is not configured." };
  if (!from) return { success: false, error: "A verified production email sender is not configured." };

  try {
    const resend = new Resend(apiKey);
    const result = await resend.emails.send({
      from,
      to,
      subject,
      ...(react ? { react } : {}),
      ...(text ? { text } : {}),
    });
    if (result?.error) {
      console.error("[email] Provider rejected the send request.");
      return { success: false, error: "Email delivery failed." };
    }
    return { success: true, data: result?.data ?? null };
  } catch {
    // Provider exceptions can contain request metadata; keep them out of logs and user responses.
    console.error("[email] Email delivery failed.");
    return { success: false, error: "Email delivery failed." };
  }
}
