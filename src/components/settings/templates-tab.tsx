"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, FileText, Pencil, Plus } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import type { BrandItem, EmailTemplateItem } from "@/components/settings/types";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";

const ALLOWLISTED_TEMPLATE_VARS = [
  "client_name",
  "client_email",
  "book_title",
  "brand_name",
  "sender_name",
  "sender_email",
  "deal_number",
  "project_stage",
] as const;

const ALLOWLISTED_SET = new Set<string>(ALLOWLISTED_TEMPLATE_VARS);

const SAMPLE_VARS: Record<string, string> = {
  client_name: "Jane Doe",
  client_email: "jane@example.com",
  book_title: "The Great Novel",
  brand_name: "Acme Publishing",
  sender_name: "Alex Rivera",
  sender_email: "alex@acmepublishing.com",
  deal_number: "DL-1042",
  project_stage: "Editing",
};

function renderPreviewText(text: string): string {
  return text.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (full, key: string) => SAMPLE_VARS[key] ?? full);
}

function findUnknownVars(subject: string, body: string): string[] {
  const found = new Set<string>();
  const combined = `${subject}\n${body}`;
  for (const match of combined.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)) {
    const key = match[1];
    if (key && !ALLOWLISTED_SET.has(key)) found.add(key);
  }
  return Array.from(found);
}
function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

type TemplateFormState = {
  name: string;
  slug: string;
  category: string;
  brandId: string;
  subject: string;
  body: string;
  isActive: boolean;
};

const EMPTY_FORM: TemplateFormState = {
  name: "",
  slug: "",
  category: "general",
  brandId: "none",
  subject: "",
  body: "",
  isActive: true,
};

export function TemplatesTab() {
  const queryClient = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<EmailTemplateItem | null>(null);
  const [form, setForm] = useState<TemplateFormState>(EMPTY_FORM);
  const [activeTarget, setActiveTarget] = useState<"subject" | "body">("body");
  const [showPreview, setShowPreview] = useState(false);
  const [pendingDeactivate, setPendingDeactivate] = useState<EmailTemplateItem | null>(null);
  const subjectRef = useRef<HTMLInputElement | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);

  const unknownVars = useMemo(() => findUnknownVars(form.subject, form.body), [form.subject, form.body]);

  const { data: brands = [] } = useQuery<BrandItem[]>({
    queryKey: ["settings", "brands"],
    queryFn: () => api<BrandItem[]>("/brands?includeInactive=true"),
  });

  const { data, isLoading } = useQuery<{ templates: EmailTemplateItem[] }>({
    queryKey: ["settings", "email-templates"],
    queryFn: () => api<{ templates: EmailTemplateItem[] }>("/email-templates"),
  });

  const templates = data?.templates ?? [];
  const brandMap = new Map(brands.map((b) => [b.id, b.name]));

  const saveMutation = useMutation({
    mutationFn: (payload: { id?: string; body: Record<string, unknown> }) =>
      payload.id
        ? api<EmailTemplateItem>(`/email-templates/${payload.id}`, { method: "PATCH", body: payload.body })
        : api<EmailTemplateItem>("/email-templates", { method: "POST", body: payload.body }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["settings", "email-templates"] });
      toast.success(editing ? "Template updated" : "Template created");
      setDialogOpen(false);
      setEditing(null);
      setForm(EMPTY_FORM);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) =>
      api<EmailTemplateItem>(`/email-templates/${id}`, { method: "PATCH", body: { isActive } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["settings", "email-templates"] });
      toast.success("Template status updated");
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const insertVariable = (varName: string) => {
    const token = `{{${varName}}}`;
    if (activeTarget === "subject") {
      const el = subjectRef.current;
      const start = el?.selectionStart ?? form.subject.length;
      const end = el?.selectionEnd ?? form.subject.length;
      const next = form.subject.slice(0, start) + token + form.subject.slice(end);
      setForm((prev) => ({ ...prev, subject: next }));
      requestAnimationFrame(() => {
        if (!el) return;
        el.focus();
        const pos = start + token.length;
        el.setSelectionRange(pos, pos);
      });
    } else {
      const el = bodyRef.current;
      const start = el?.selectionStart ?? form.body.length;
      const end = el?.selectionEnd ?? form.body.length;
      const next = form.body.slice(0, start) + token + form.body.slice(end);
      setForm((prev) => ({ ...prev, body: next }));
      requestAnimationFrame(() => {
        if (!el) return;
        el.focus();
        const pos = start + token.length;
        el.setSelectionRange(pos, pos);
      });
    }
  };

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setShowPreview(false);
    setDialogOpen(true);
  };

  const openEdit = (tpl: EmailTemplateItem) => {
    setEditing(tpl);
    setShowPreview(false);
    setForm({
      name: tpl.name,
      slug: tpl.slug,
      category: tpl.category,
      brandId: tpl.brandId ?? "none",
      subject: tpl.subject,
      body: tpl.body,
      isActive: tpl.isActive,
    });
    setDialogOpen(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    saveMutation.mutate({
      id: editing?.id,
      body: {
        name: form.name.trim(),
        slug: (form.slug.trim() || slugify(form.name)).toLowerCase(),
        category: form.category.trim() || "general",
        brandId: form.brandId === "none" ? null : form.brandId,
        subject: form.subject.trim(),
        body: form.body.trim(),
        isActive: form.isActive,
      },
    });
  };

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <CardTitle className="font-heading text-lg">Email Templates</CardTitle>
          <CardDescription>
            Reusable client email templates with strict allowlisted merge variables.
          </CardDescription>
        </div>
        <Button type="button" onClick={openCreate}>
          <Plus data-icon="inline-start" aria-hidden="true" />
          <span>New template</span>
        </Button>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="flex items-center justify-center py-10">
            <Spinner />
          </div>
        ) : templates.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FileText className="size-4" />
              </EmptyMedia>
              <EmptyTitle>No email templates</EmptyTitle>
              <EmptyDescription>Create standardized templates for onboarding, handoffs, and follow-ups.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Template</TableHead>
                <TableHead>Category</TableHead>
                <TableHead>Brand</TableHead>
                <TableHead>Subject</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {templates.map((tpl) => (
                <TableRow key={tpl.id}>
                  <TableCell>
                    <div className="flex flex-col">
                      <span className="font-medium">{tpl.name}</span>
                      <span className="text-xs text-muted-foreground">{tpl.slug}</span>
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline">{tpl.category}</Badge>
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {tpl.brandId ? (brandMap.get(tpl.brandId) ?? "Brand") : "All brands"}
                  </TableCell>
                  <TableCell className="max-w-64 truncate text-sm text-muted-foreground">{tpl.subject}</TableCell>
                  <TableCell>
                    <Switch
                      checked={tpl.isActive}
                      aria-label={`Toggle ${tpl.name} active status`}
                      disabled={toggleMutation.isPending && toggleMutation.variables?.id === tpl.id}
                      onCheckedChange={(checked) => {
                        if (!checked && tpl.isActive) {
                          setPendingDeactivate(tpl);
                        } else {
                          toggleMutation.mutate({ id: tpl.id, isActive: checked });
                        }
                      }}
                    />
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Edit ${tpl.name}`}
                      onClick={() => openEdit(tpl)}
                    >
                      <Pencil className="size-4" aria-hidden="true" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{editing ? `Edit ${editing.name}` : "New email template"}</DialogTitle>
            <DialogDescription>
              Click any variable chip below to insert it into the {activeTarget} field.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="flex flex-col gap-5">
            <FieldGroup>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="tpl-name">Template name</FieldLabel>
                  <Input
                    id="tpl-name"
                    required
                    value={form.name}
                    onChange={(e) => {
                      const nextName = e.target.value;
                      setForm((prev) => ({
                        ...prev,
                        name: nextName,
                        slug: editing ? prev.slug : slugify(nextName),
                      }));
                    }}
                    placeholder="Welcome Handoff"
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="tpl-slug">Slug</FieldLabel>
                  <Input
                    id="tpl-slug"
                    required
                    value={form.slug}
                    onChange={(e) => setForm((prev) => ({ ...prev, slug: e.target.value }))}
                    placeholder="welcome-handoff"
                  />
                </Field>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="tpl-category">Category</FieldLabel>
                  <Input
                    id="tpl-category"
                    required
                    value={form.category}
                    onChange={(e) => setForm((prev) => ({ ...prev, category: e.target.value }))}
                    placeholder="onboarding"
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="tpl-brand">Brand</FieldLabel>
                  <Select
                    value={form.brandId}
                    onValueChange={(v) => setForm((prev) => ({ ...prev, brandId: v }))}
                  >
                    <SelectTrigger id="tpl-brand">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="none">All brands</SelectItem>
                        {brands.map((b) => (
                          <SelectItem key={b.id} value={b.id}>
                            {b.name}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
              </div>

              <div className="flex items-center justify-between gap-2">
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs font-medium text-muted-foreground">Allowlisted variables</span>
                  <div className="flex flex-wrap gap-1.5">
                    {ALLOWLISTED_TEMPLATE_VARS.map((v) => (
                      <Button
                        key={v}
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="h-7 px-2 font-mono text-xs"
                        onClick={() => insertVariable(v)}
                      >
                        {`{{${v}}}`}
                      </Button>
                    ))}
                  </div>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="shrink-0"
                  onClick={() => setShowPreview((v) => !v)}
                >
                  <Eye data-icon="inline-start" aria-hidden="true" />
                  <span>{showPreview ? "Edit" : "Preview"}</span>
                </Button>
              </div>

              {unknownVars.length > 0 && (
                <Alert variant="destructive">
                  <AlertTitle>Unknown template variables</AlertTitle>
                  <AlertDescription>
                    Not in the allowlist: {unknownVars.map((v) => `{{${v}}}`).join(", ")}. Only allowlisted variables will be substituted.
                  </AlertDescription>
                </Alert>
              )}

              {showPreview ? (
                <div className="flex flex-col gap-3 rounded-md border bg-muted/30 p-4 text-sm">
                  <div className="flex flex-col gap-0.5">
                    <span className="text-xs font-medium text-muted-foreground">Rendered subject</span>
                    <span className="font-medium">{renderPreviewText(form.subject) || "(Empty)"}</span>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <span className="text-xs font-medium text-muted-foreground">Rendered body</span>
                    <p className="whitespace-pre-wrap leading-relaxed">
                      {renderPreviewText(form.body) || "(Empty)"}
                    </p>
                  </div>
                </div>
              ) : (
                <>
                  <Field>
                    <FieldLabel htmlFor="tpl-subject">Subject</FieldLabel>
                    <Input
                      ref={subjectRef}
                      id="tpl-subject"
                      required
                      onFocus={() => setActiveTarget("subject")}
                      value={form.subject}
                      onChange={(e) => setForm((prev) => ({ ...prev, subject: e.target.value }))}
                      placeholder="Welcome to {{brand_name}} — {{book_title}}"
                    />
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="tpl-body">Body</FieldLabel>
                    <Textarea
                      ref={bodyRef}
                      id="tpl-body"
                      required
                      rows={7}
                      onFocus={() => setActiveTarget("body")}
                      value={form.body}
                      onChange={(e) => setForm((prev) => ({ ...prev, body: e.target.value }))}
                      placeholder={"Hi {{client_name}},\n\nI'm {{sender_name}}, your dedicated project manager for {{book_title}}…"}
                    />
                    <FieldDescription>Only allowlisted variables are permitted.</FieldDescription>
                  </Field>
                </>
              )}

              <Field orientation="horizontal">
                <Switch
                  id="tpl-active"
                  checked={form.isActive}
                  onCheckedChange={(checked) => setForm((prev) => ({ ...prev, isActive: checked }))}
                />
                <FieldLabel htmlFor="tpl-active">Active</FieldLabel>
              </Field>
            </FieldGroup>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saveMutation.isPending}>
                {saveMutation.isPending ? <Spinner data-icon="inline-start" /> : null}
                <span>{editing ? "Save changes" : "Create template"}</span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <AlertDialog
        open={Boolean(pendingDeactivate)}
        onOpenChange={(open) => !open && setPendingDeactivate(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Deactivate &ldquo;{pendingDeactivate?.name}&rdquo;?</AlertDialogTitle>
            <AlertDialogDescription>
              Staff will no longer see this template when composing client emails.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (pendingDeactivate) {
                  toggleMutation.mutate({ id: pendingDeactivate.id, isActive: false });
                }
                setPendingDeactivate(null);
              }}
            >
              Deactivate
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
