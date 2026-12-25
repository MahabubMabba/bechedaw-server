import { z } from "zod";
import { getDB } from "../../config/db.js";
import { notifyAdmins } from "../../utils/notify.js";

const contactSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(80),
  email: z.string().trim().email("Enter a valid email address").max(120),
  subject: z.string().trim().min(3, "Subject must be at least 3 characters").max(120),
  message: z.string().trim().min(10, "Message must be at least 10 characters").max(2000),
});

/** Stores contact messages as admin notifications so no extra collection is needed. */
export async function submitContactMessage(req, res) {
  const data = contactSchema.parse(req.body || {});
  await notifyAdmins({
    type: "contact_message",
    title: `Contact: ${data.subject}`,
    message: `From ${data.name} (${data.email}): ${data.message}`,
    link: "/dashboard/notifications",
    metadata: { fromName: data.name, fromEmail: data.email, subject: data.subject },
  });
  res.status(201).json({ message: "Thanks for reaching out. Our team will reply by email." });
}
