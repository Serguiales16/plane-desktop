import { z } from "zod";
export const destination = z.union([z.enum(["Personal", "UPANGO"]), z.templateLiteral(["project:", z.uuid()])]);
const id = z.string().max(120);
export const settings = z.strictObject({
  origin: z
    .string()
    .regex(/^https:\/\/plane\.serguialescloud\.dev\/?$/)
    .transform((s) => new URL(s).origin),
  workspace: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,80}$/),
  profile: z.string().trim().min(1).max(64),
  defaultProject: destination,
  theme: z.enum(["system", "light", "dark"]),
  startup: z.boolean(),
  tray: z.boolean(),
  keys: z.record(
    z.enum(["capture", "voice", "main", "search", "screen", "clip"]),
    z.string().max(70),
  ),
  model: z.enum(["base", "small"]),
  device: z.string().max(500),
  vocab: z.string().max(600),
  engine: z.enum(["local","openai"]).optional(),
  silence: z.number().min(0).max(120),
});
const file = z.strictObject({
  name: z
    .string()
    .min(1)
    .max(255)
    .regex(/^[^/\\\0]+$/),
  mime: z
    .string()
    .max(150)
    .regex(/^[\w.+-]+\/[\w.+-]+$/),
  data: z.base64().max(7000000),
});
export const draft = z.strictObject({
  title: z.string().max(255),
  description: z.string().max(100000),
  project: destination,
  priority: z.enum(["none", "urgent", "high", "medium", "low"]),
  date: z.union([z.iso.date(), z.literal("")]).optional(),
  state: id.optional(),
  labels: z.array(id).max(100).optional(),
  module: id.optional(),
  assignee: id.optional(),
  files: z.array(file).max(5).optional(),
});
export const shortcut = (s: string) =>
  /^(?:(?:Ctrl|Control|CommandOrControl|CmdOrCtrl|Alt|Shift|Super)\+){1,3}(?:[A-Z0-9]|Space|F(?:[1-9]|1\d|2[0-4]))$/i.test(
    s,
  ) && /ctrl|control|alt|super/i.test(s);
