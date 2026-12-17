"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CreditCard, Pencil, Plus, Share2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import {
  type BrandItem,
  LEAD_CHANNEL_LABELS,
  type LeadChannel,
  type LeadSourceItem,
  type PaymentModeItem,
  PROCESSOR_LABELS,
  type ProcessorType,
} from "@/components/settings/types";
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
import { api } from "@/lib/api";

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

type ModeFormState = {
  name: string;
  slug: string;
  processorType: ProcessorType;
  brandId: string;
  defaultFeeBps: string;
  isActive: boolean;
};

const EMPTY_MODE_FORM: ModeFormState = {
  name: "",
  slug: "",
  processorType: "card",
  brandId: "none",
  defaultFeeBps: "0",
  isActive: true,
};

type SourceFormState = {
  name: string;
  slug: string;
  channel: LeadChannel;
  isActive: boolean;
};

const EMPTY_SOURCE_FORM: SourceFormState = {
  name: "",
  slug: "",
  channel: "organic",
  isActive: true,
};

export function PaymentModesTab() {
  const queryClient = useQueryClient();

  const [modeDialogOpen, setModeDialogOpen] = useState(false);
  const [editingMode, setEditingMode] = useState<PaymentModeItem | null>(null);
  const [modeForm, setModeForm] = useState<ModeFormState>(EMPTY_MODE_FORM);

  const [sourceDialogOpen, setSourceDialogOpen] = useState(false);
  const [editingSource, setEditingSource] = useState<LeadSourceItem | null>(null);
  const [sourceForm, setSourceForm] = useState<SourceFormState>(EMPTY_SOURCE_FORM);
  const [pendingDeactivateMode, setPendingDeactivateMode] = useState<PaymentModeItem | null>(null);
  const [pendingDeactivateSource, setPendingDeactivateSource] = useState<LeadSourceItem | null>(null);

  const { data: brands = [] } = useQuery<BrandItem[]>({
    queryKey: ["settings", "brands"],
    queryFn: () => api<BrandItem[]>("/brands?includeInactive=true"),
  });

  const { data: modes = [], isLoading: loadingModes } = useQuery<PaymentModeItem[]>({
    queryKey: ["settings", "payment-modes"],
    queryFn: () => api<PaymentModeItem[]>("/payment-modes?includeInactive=true"),
  });

  const { data: sources = [], isLoading: loadingSources } = useQuery<LeadSourceItem[]>({
    queryKey: ["settings", "lead-sources"],
    queryFn: () => api<LeadSourceItem[]>("/lead-sources?includeInactive=true"),
  });

  const brandMap = new Map(brands.map((b) => [b.id, b.name]));

  const saveModeMutation = useMutation({
    mutationFn: (payload: { id?: string; body: Record<string, unknown> }) =>
      payload.id
        ? api<PaymentModeItem>(`/payment-modes/${payload.id}`, { method: "PATCH", body: payload.body })
        : api<PaymentModeItem>("/payment-modes", { method: "POST", body: payload.body }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["settings", "payment-modes"] });
      toast.success(editingMode ? "Payment mode updated" : "Payment mode created");
      setModeDialogOpen(false);
      setEditingMode(null);
      setModeForm(EMPTY_MODE_FORM);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const toggleModeMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) =>
      api<PaymentModeItem>(`/payment-modes/${id}`, { method: "PATCH", body: { isActive } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["settings", "payment-modes"] });
      toast.success("Payment mode status updated");
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const saveSourceMutation = useMutation({
    mutationFn: (payload: { id?: string; body: Record<string, unknown> }) =>
      payload.id
        ? api<LeadSourceItem>(`/lead-sources/${payload.id}`, { method: "PATCH", body: payload.body })
        : api<LeadSourceItem>("/lead-sources", { method: "POST", body: payload.body }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["settings", "lead-sources"] });
      toast.success(editingSource ? "Lead source updated" : "Lead source created");
      setSourceDialogOpen(false);
      setEditingSource(null);
      setSourceForm(EMPTY_SOURCE_FORM);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const toggleSourceMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) =>
      api<LeadSourceItem>(`/lead-sources/${id}`, { method: "PATCH", body: { isActive } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["settings", "lead-sources"] });
      toast.success("Lead source status updated");
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const handleModeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const feeBps = Number.parseInt(modeForm.defaultFeeBps || "0", 10);
    saveModeMutation.mutate({
      id: editingMode?.id,
      body: {
        name: modeForm.name.trim(),
        slug: (modeForm.slug.trim() || slugify(modeForm.name)).toLowerCase(),
        processorType: modeForm.processorType,
        brandId: modeForm.brandId === "none" ? null : modeForm.brandId,
        defaultFeeBps: Number.isFinite(feeBps) ? feeBps : 0,
        isActive: modeForm.isActive,
      },
    });
  };

  const handleSourceSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    saveSourceMutation.mutate({
      id: editingSource?.id,
      body: {
        name: sourceForm.name.trim(),
        slug: (sourceForm.slug.trim() || slugify(sourceForm.name)).toLowerCase(),
        channel: sourceForm.channel,
        isActive: sourceForm.isActive,
      },
    });
  };

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-4">
          <div className="flex flex-col gap-1">
            <CardTitle className="font-heading text-lg">Payment Modes</CardTitle>
            <CardDescription>
              Processors, card gateways, wire accounts, and default processing fees in basis points.
            </CardDescription>
            <AlertDialog
        open={Boolean(pendingDeactivateMode)}
        onOpenChange={(open) => !open && setPendingDeactivateMode(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Deactivate &ldquo;{pendingDeactivateMode?.name}&rdquo;?</AlertDialogTitle>
            <AlertDialogDescription>
              This payment mode will be hidden when logging new payments.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (pendingDeactivateMode) {
                  toggleModeMutation.mutate({ id: pendingDeactivateMode.id, isActive: false });
                }
                setPendingDeactivateMode(null);
              }}
            >
              Deactivate
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={Boolean(pendingDeactivateSource)}
        onOpenChange={(open) => !open && setPendingDeactivateSource(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Deactivate &ldquo;{pendingDeactivateSource?.name}&rdquo;?</AlertDialogTitle>
            <AlertDialogDescription>
              This lead source will be hidden when creating new leads.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (pendingDeactivateSource) {
                  toggleSourceMutation.mutate({ id: pendingDeactivateSource.id, isActive: false });
                }
                setPendingDeactivateSource(null);
              }}
            >
              Deactivate
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
          <Button
            type="button"
            onClick={() => {
              setEditingMode(null);
              setModeForm(EMPTY_MODE_FORM);
              setModeDialogOpen(true);
            }}
          >
            <Plus data-icon="inline-start" aria-hidden="true" />
            <span>New payment mode</span>
          </Button>
        </CardHeader>
        <CardContent>
          {loadingModes ? (
            <div className="flex items-center justify-center py-8">
              <Spinner />
              <AlertDialog
        open={Boolean(pendingDeactivateMode)}
        onOpenChange={(open) => !open && setPendingDeactivateMode(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Deactivate &ldquo;{pendingDeactivateMode?.name}&rdquo;?</AlertDialogTitle>
            <AlertDialogDescription>
              This payment mode will be hidden when logging new payments.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (pendingDeactivateMode) {
                  toggleModeMutation.mutate({ id: pendingDeactivateMode.id, isActive: false });
                }
                setPendingDeactivateMode(null);
              }}
            >
              Deactivate
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={Boolean(pendingDeactivateSource)}
        onOpenChange={(open) => !open && setPendingDeactivateSource(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Deactivate &ldquo;{pendingDeactivateSource?.name}&rdquo;?</AlertDialogTitle>
            <AlertDialogDescription>
              This lead source will be hidden when creating new leads.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (pendingDeactivateSource) {
                  toggleSourceMutation.mutate({ id: pendingDeactivateSource.id, isActive: false });
                }
                setPendingDeactivateSource(null);
              }}
            >
              Deactivate
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
          ) : modes.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <CreditCard className="size-4" />
                </EmptyMedia>
                <EmptyTitle>No payment modes</EmptyTitle>
                <EmptyDescription>Add payment processors or bank transfer modes for deal logging.</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Mode</TableHead>
                  <TableHead>Processor</TableHead>
                  <TableHead>Brand</TableHead>
                  <TableHead>Default Fee</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {modes.map((mode) => (
                  <TableRow key={mode.id}>
                    <TableCell>
                      <div className="flex flex-col">
                        <span className="font-medium">{mode.name}</span>
                        <span className="text-xs text-muted-foreground">{mode.slug}</span>
                        <AlertDialog
        open={Boolean(pendingDeactivateMode)}
        onOpenChange={(open) => !open && setPendingDeactivateMode(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Deactivate &ldquo;{pendingDeactivateMode?.name}&rdquo;?</AlertDialogTitle>
            <AlertDialogDescription>
              This payment mode will be hidden when logging new payments.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (pendingDeactivateMode) {
                  toggleModeMutation.mutate({ id: pendingDeactivateMode.id, isActive: false });
                }
                setPendingDeactivateMode(null);
              }}
            >
              Deactivate
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={Boolean(pendingDeactivateSource)}
        onOpenChange={(open) => !open && setPendingDeactivateSource(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Deactivate &ldquo;{pendingDeactivateSource?.name}&rdquo;?</AlertDialogTitle>
            <AlertDialogDescription>
              This lead source will be hidden when creating new leads.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (pendingDeactivateSource) {
                  toggleSourceMutation.mutate({ id: pendingDeactivateSource.id, isActive: false });
                }
                setPendingDeactivateSource(null);
              }}
            >
              Deactivate
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline">{PROCESSOR_LABELS[mode.processorType]}</Badge>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {mode.brandId ? (brandMap.get(mode.brandId) ?? "Assigned") : "All brands"}
                    </TableCell>
                    <TableCell className="text-sm tabular-nums">
                      {mode.defaultFeeBps} bps ({(mode.defaultFeeBps / 100).toFixed(2)}%)
                    </TableCell>
                    <TableCell>
                      <Switch
                        checked={mode.isActive}
                        aria-label={`Toggle ${mode.name} active status`}
                        disabled={toggleModeMutation.isPending && toggleModeMutation.variables?.id === mode.id}
                        onCheckedChange={(checked) => {
                          if (!checked && mode.isActive) {
                            setPendingDeactivateMode(mode);
                          } else {
                            toggleModeMutation.mutate({ id: mode.id, isActive: checked });
                          }
                        }}
                      />
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Edit ${mode.name}`}
                        onClick={() => {
                          setEditingMode(mode);
                          setModeForm({
                            name: mode.name,
                            slug: mode.slug,
                            processorType: mode.processorType,
                            brandId: mode.brandId ?? "none",
                            defaultFeeBps: String(mode.defaultFeeBps),
                            isActive: mode.isActive,
                          });
                          setModeDialogOpen(true);
                        }}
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
      </Card>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-4">
          <div className="flex flex-col gap-1">
            <CardTitle className="font-heading text-lg">Lead Sources</CardTitle>
            <CardDescription>
              Attribution channels for incoming leads and ad campaigns.
            </CardDescription>
            <AlertDialog
        open={Boolean(pendingDeactivateMode)}
        onOpenChange={(open) => !open && setPendingDeactivateMode(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Deactivate &ldquo;{pendingDeactivateMode?.name}&rdquo;?</AlertDialogTitle>
            <AlertDialogDescription>
              This payment mode will be hidden when logging new payments.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (pendingDeactivateMode) {
                  toggleModeMutation.mutate({ id: pendingDeactivateMode.id, isActive: false });
                }
                setPendingDeactivateMode(null);
              }}
            >
              Deactivate
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={Boolean(pendingDeactivateSource)}
        onOpenChange={(open) => !open && setPendingDeactivateSource(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Deactivate &ldquo;{pendingDeactivateSource?.name}&rdquo;?</AlertDialogTitle>
            <AlertDialogDescription>
              This lead source will be hidden when creating new leads.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (pendingDeactivateSource) {
                  toggleSourceMutation.mutate({ id: pendingDeactivateSource.id, isActive: false });
                }
                setPendingDeactivateSource(null);
              }}
            >
              Deactivate
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
          <Button
            type="button"
            onClick={() => {
              setEditingSource(null);
              setSourceForm(EMPTY_SOURCE_FORM);
              setSourceDialogOpen(true);
            }}
          >
            <Plus data-icon="inline-start" aria-hidden="true" />
            <span>New lead source</span>
          </Button>
        </CardHeader>
        <CardContent>
          {loadingSources ? (
            <div className="flex items-center justify-center py-8">
              <Spinner />
              <AlertDialog
        open={Boolean(pendingDeactivateMode)}
        onOpenChange={(open) => !open && setPendingDeactivateMode(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Deactivate &ldquo;{pendingDeactivateMode?.name}&rdquo;?</AlertDialogTitle>
            <AlertDialogDescription>
              This payment mode will be hidden when logging new payments.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (pendingDeactivateMode) {
                  toggleModeMutation.mutate({ id: pendingDeactivateMode.id, isActive: false });
                }
                setPendingDeactivateMode(null);
              }}
            >
              Deactivate
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={Boolean(pendingDeactivateSource)}
        onOpenChange={(open) => !open && setPendingDeactivateSource(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Deactivate &ldquo;{pendingDeactivateSource?.name}&rdquo;?</AlertDialogTitle>
            <AlertDialogDescription>
              This lead source will be hidden when creating new leads.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (pendingDeactivateSource) {
                  toggleSourceMutation.mutate({ id: pendingDeactivateSource.id, isActive: false });
                }
                setPendingDeactivateSource(null);
              }}
            >
              Deactivate
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
          ) : sources.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Share2 className="size-4" />
                </EmptyMedia>
                <EmptyTitle>No lead sources</EmptyTitle>
                <EmptyDescription>Define acquisition channels to track lead conversion and ROI.</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Source</TableHead>
                  <TableHead>Channel</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sources.map((src) => (
                  <TableRow key={src.id}>
                    <TableCell>
                      <div className="flex flex-col">
                        <span className="font-medium">{src.name}</span>
                        <span className="text-xs text-muted-foreground">{src.slug}</span>
                        <AlertDialog
        open={Boolean(pendingDeactivateMode)}
        onOpenChange={(open) => !open && setPendingDeactivateMode(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Deactivate &ldquo;{pendingDeactivateMode?.name}&rdquo;?</AlertDialogTitle>
            <AlertDialogDescription>
              This payment mode will be hidden when logging new payments.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (pendingDeactivateMode) {
                  toggleModeMutation.mutate({ id: pendingDeactivateMode.id, isActive: false });
                }
                setPendingDeactivateMode(null);
              }}
            >
              Deactivate
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={Boolean(pendingDeactivateSource)}
        onOpenChange={(open) => !open && setPendingDeactivateSource(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Deactivate &ldquo;{pendingDeactivateSource?.name}&rdquo;?</AlertDialogTitle>
            <AlertDialogDescription>
              This lead source will be hidden when creating new leads.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (pendingDeactivateSource) {
                  toggleSourceMutation.mutate({ id: pendingDeactivateSource.id, isActive: false });
                }
                setPendingDeactivateSource(null);
              }}
            >
              Deactivate
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline">{LEAD_CHANNEL_LABELS[src.channel]}</Badge>
                    </TableCell>
                    <TableCell>
                      <Switch
                        checked={src.isActive}
                        aria-label={`Toggle ${src.name} active status`}
                        disabled={toggleSourceMutation.isPending && toggleSourceMutation.variables?.id === src.id}
                        onCheckedChange={(checked) => {
                          if (!checked && src.isActive) {
                            setPendingDeactivateSource(src);
                          } else {
                            toggleSourceMutation.mutate({ id: src.id, isActive: checked });
                          }
                        }}
                      />
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Edit ${src.name}`}
                        onClick={() => {
                          setEditingSource(src);
                          setSourceForm({
                            name: src.name,
                            slug: src.slug,
                            channel: src.channel,
                            isActive: src.isActive,
                          });
                          setSourceDialogOpen(true);
                        }}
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
      </Card>

      <Dialog open={modeDialogOpen} onOpenChange={setModeDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{editingMode ? `Edit ${editingMode.name}` : "New payment mode"}</DialogTitle>
            <DialogDescription>Configure processor type, brand scope, and default fee.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleModeSubmit} className="flex flex-col gap-5">
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="mode-name">Name</FieldLabel>
                <Input
                  id="mode-name"
                  required
                  value={modeForm.name}
                  onChange={(e) => {
                    const nextName = e.target.value;
                    setModeForm((prev) => ({
                      ...prev,
                      name: nextName,
                      slug: editingMode ? prev.slug : slugify(nextName),
                    }));
                  }}
                  placeholder="Stripe Card"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="mode-slug">Slug</FieldLabel>
                <Input
                  id="mode-slug"
                  required
                  value={modeForm.slug}
                  onChange={(e) => setModeForm((prev) => ({ ...prev, slug: e.target.value }))}
                  placeholder="stripe-card"
                />
              </Field>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="mode-processor">Processor type</FieldLabel>
                  <Select
                    value={modeForm.processorType}
                    onValueChange={(v) => setModeForm((prev) => ({ ...prev, processorType: v as ProcessorType }))}
                  >
                    <SelectTrigger id="mode-processor">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {(Object.keys(PROCESSOR_LABELS) as ProcessorType[]).map((key) => (
                          <SelectItem key={key} value={key}>
                            {PROCESSOR_LABELS[key]}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
                <Field>
                  <FieldLabel htmlFor="mode-fee">Default fee (bps)</FieldLabel>
                  <Input
                    id="mode-fee"
                    type="number"
                    min={0}
                    max={10000}
                    value={modeForm.defaultFeeBps}
                    onChange={(e) => setModeForm((prev) => ({ ...prev, defaultFeeBps: e.target.value }))}
                  />
                  <FieldDescription>290 bps = 2.90%</FieldDescription>
                </Field>
                <AlertDialog
        open={Boolean(pendingDeactivateMode)}
        onOpenChange={(open) => !open && setPendingDeactivateMode(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Deactivate &ldquo;{pendingDeactivateMode?.name}&rdquo;?</AlertDialogTitle>
            <AlertDialogDescription>
              This payment mode will be hidden when logging new payments.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (pendingDeactivateMode) {
                  toggleModeMutation.mutate({ id: pendingDeactivateMode.id, isActive: false });
                }
                setPendingDeactivateMode(null);
              }}
            >
              Deactivate
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={Boolean(pendingDeactivateSource)}
        onOpenChange={(open) => !open && setPendingDeactivateSource(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Deactivate &ldquo;{pendingDeactivateSource?.name}&rdquo;?</AlertDialogTitle>
            <AlertDialogDescription>
              This lead source will be hidden when creating new leads.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (pendingDeactivateSource) {
                  toggleSourceMutation.mutate({ id: pendingDeactivateSource.id, isActive: false });
                }
                setPendingDeactivateSource(null);
              }}
            >
              Deactivate
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
              <Field>
                <FieldLabel htmlFor="mode-brand">Brand (optional)</FieldLabel>
                <Select
                  value={modeForm.brandId}
                  onValueChange={(v) => setModeForm((prev) => ({ ...prev, brandId: v }))}
                >
                  <SelectTrigger id="mode-brand">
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
              <Field orientation="horizontal">
                <Switch
                  id="mode-active"
                  checked={modeForm.isActive}
                  onCheckedChange={(checked) => setModeForm((prev) => ({ ...prev, isActive: checked }))}
                />
                <FieldLabel htmlFor="mode-active">Active</FieldLabel>
              </Field>
            </FieldGroup>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setModeDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saveModeMutation.isPending}>
                {saveModeMutation.isPending ? <Spinner data-icon="inline-start" /> : null}
                <span>{editingMode ? "Save changes" : "Create mode"}</span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={sourceDialogOpen} onOpenChange={setSourceDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{editingSource ? `Edit ${editingSource.name}` : "New lead source"}</DialogTitle>
            <DialogDescription>Group incoming leads by acquisition channel.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSourceSubmit} className="flex flex-col gap-5">
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="source-name">Name</FieldLabel>
                <Input
                  id="source-name"
                  required
                  value={sourceForm.name}
                  onChange={(e) => {
                    const nextName = e.target.value;
                    setSourceForm((prev) => ({
                      ...prev,
                      name: nextName,
                      slug: editingSource ? prev.slug : slugify(nextName),
                    }));
                  }}
                  placeholder="Google Search Campaign"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="source-slug">Slug</FieldLabel>
                <Input
                  id="source-slug"
                  required
                  value={sourceForm.slug}
                  onChange={(e) => setSourceForm((prev) => ({ ...prev, slug: e.target.value }))}
                  placeholder="google-search"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="source-channel">Channel</FieldLabel>
                <Select
                  value={sourceForm.channel}
                  onValueChange={(v) => setSourceForm((prev) => ({ ...prev, channel: v as LeadChannel }))}
                >
                  <SelectTrigger id="source-channel">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {(Object.keys(LEAD_CHANNEL_LABELS) as LeadChannel[]).map((ch) => (
                        <SelectItem key={ch} value={ch}>
                          {LEAD_CHANNEL_LABELS[ch]}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
              <Field orientation="horizontal">
                <Switch
                  id="source-active"
                  checked={sourceForm.isActive}
                  onCheckedChange={(checked) => setSourceForm((prev) => ({ ...prev, isActive: checked }))}
                />
                <FieldLabel htmlFor="source-active">Active</FieldLabel>
              </Field>
            </FieldGroup>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setSourceDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saveSourceMutation.isPending}>
                {saveSourceMutation.isPending ? <Spinner data-icon="inline-start" /> : null}
                <span>{editingSource ? "Save changes" : "Create source"}</span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <AlertDialog
        open={Boolean(pendingDeactivateMode)}
        onOpenChange={(open) => !open && setPendingDeactivateMode(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Deactivate &ldquo;{pendingDeactivateMode?.name}&rdquo;?</AlertDialogTitle>
            <AlertDialogDescription>
              This payment mode will be hidden when logging new payments.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (pendingDeactivateMode) {
                  toggleModeMutation.mutate({ id: pendingDeactivateMode.id, isActive: false });
                }
                setPendingDeactivateMode(null);
              }}
            >
              Deactivate
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={Boolean(pendingDeactivateSource)}
        onOpenChange={(open) => !open && setPendingDeactivateSource(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Deactivate &ldquo;{pendingDeactivateSource?.name}&rdquo;?</AlertDialogTitle>
            <AlertDialogDescription>
              This lead source will be hidden when creating new leads.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (pendingDeactivateSource) {
                  toggleSourceMutation.mutate({ id: pendingDeactivateSource.id, isActive: false });
                }
                setPendingDeactivateSource(null);
              }}
            >
              Deactivate
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
