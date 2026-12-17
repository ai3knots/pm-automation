"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Download, FileSpreadsheet, Upload } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";

type ImportBatchSummary = {
  id: string;
  entityType: "leads" | "legacy_deals";
  fileName: string;
  status: string;
  totalRows: number;
  validRows: number;
  errorRows: number;
  createdRows: number;
  skippedRows: number;
  detectedHeaders: string[];
  columnMapping: Record<string, string> | null;
  createdAt: string;
};

type ImportBatchDetail = ImportBatchSummary & {
  rows: {
    id: string;
    rowNumber: number;
    status: string;
    errorMessage: string | null;
    rawData: Record<string, unknown>;
  }[];
};

const LEAD_TARGET_FIELDS = [
  { value: "__ignore__", label: "Ignore column" },
  { value: "name", label: "Lead name" },
  { value: "email", label: "Email" },
  { value: "phone", label: "Phone" },
  { value: "leadStage", label: "Stage" },
  { value: "brand", label: "Brand" },
  { value: "source", label: "Lead source" },
  { value: "gclid", label: "GCLID" },
  { value: "keyword", label: "Keyword" },
  { value: "notes", label: "Notes" },
];

const DEAL_TARGET_FIELDS = [
  { value: "__ignore__", label: "Ignore column" },
  { value: "clientEmail", label: "Client email" },
  { value: "clientName", label: "Client name" },
  { value: "title", label: "Deal title" },
  { value: "brand", label: "Brand" },
  { value: "grossDollars", label: "Gross amount ($)" },
  { value: "paidDollars", label: "Paid amount ($)" },
  { value: "closedAt", label: "Closed date" },
];

export function ImportWizardTab() {
  const queryClient = useQueryClient();
  const [entityType, setEntityType] = useState<"leads" | "legacy_deals">("leads");
  const [file, setFile] = useState<File | null>(null);
  const [activeBatch, setActiveBatch] = useState<ImportBatchDetail | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [duplicatePolicy, setDuplicatePolicy] = useState<"skip" | "update_blanks" | "error">(
    "skip",
  );

  const batchesQuery = useQuery({
    queryKey: ["imports"],
    queryFn: () => api<ImportBatchSummary[]>("/imports"),
  });

  const uploadMutation = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error("Choose a CSV or XLSX file");
      const form = new FormData();
      form.append("file", file);
      form.append("entityType", entityType);
      return api<ImportBatchDetail>("/imports", { method: "POST", body: form });
    },
    onSuccess: (batch) => {
      toast.success(`Uploaded ${batch.totalRows} rows`);
      setActiveBatch(batch);
      const initialMap: Record<string, string> = {};
      for (const h of batch.detectedHeaders ?? []) {
        initialMap[h] = batch.columnMapping?.[h] ?? "__ignore__";
      }
      setMapping(initialMap);
      queryClient.invalidateQueries({ queryKey: ["imports"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const validateMutation = useMutation({
    mutationFn: async () => {
      if (!activeBatch) throw new Error("No active batch");
      const cleanMap: Record<string, string> = {};
      for (const [k, v] of Object.entries(mapping)) {
        if (v && v !== "__ignore__") cleanMap[k] = v;
      }
      return api<ImportBatchDetail>(`/imports/${activeBatch.id}`, {
        method: "PATCH",
        body: { columnMapping: cleanMap, duplicatePolicy },
      });
    },
    onSuccess: (batch) => {
      toast.success(`Dry-run complete: ${batch.validRows} valid, ${batch.errorRows} errors`);
      setActiveBatch(batch);
      queryClient.invalidateQueries({ queryKey: ["imports"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const commitMutation = useMutation({
    mutationFn: async () => {
      if (!activeBatch) throw new Error("No active batch");
      return api<ImportBatchDetail>(`/imports/${activeBatch.id}/commit`, {
        method: "POST",
        body: {},
      });
    },
    onSuccess: (batch) => {
      toast.success(`Imported ${batch.createdRows} rows (${batch.skippedRows} skipped)`);
      setActiveBatch(batch);
      queryClient.invalidateQueries({ queryKey: ["imports"] });
      queryClient.invalidateQueries({ queryKey: ["leads"] });
      queryClient.invalidateQueries({ queryKey: ["deals"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const loadBatch = async (batchId: string) => {
    try {
      const batch = await api<ImportBatchDetail>(`/imports/${batchId}`);
      setActiveBatch(batch);
      setEntityType(batch.entityType);
      const initialMap: Record<string, string> = {};
      for (const h of batch.detectedHeaders ?? []) {
        initialMap[h] = batch.columnMapping?.[h] ?? "__ignore__";
      }
      setMapping(initialMap);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not load import batch");
    }
  };

  const targetFields =
    (activeBatch?.entityType ?? entityType) === "leads"
      ? LEAD_TARGET_FIELDS
      : DEAL_TARGET_FIELDS;

  return (
    <div className="flex flex-col gap-6">
      {/* Stage 1: Upload */}
      <div className="flex flex-col gap-4 rounded-xl border bg-card p-5">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-heading text-base font-semibold">1. Upload CSV or XLSX</h3>
            <p className="text-xs text-muted-foreground">
              Upload a spreadsheet of leads or legacy deals to map, validate, and import.
            </p>
          </div>
          {activeBatch && (
            <Badge variant="outline" className="text-xs">
              Batch: {activeBatch.fileName} ({activeBatch.status})
            </Badge>
          )}
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <Field className="w-48">
            <FieldLabel className="text-xs">Import type</FieldLabel>
            <Select
              value={entityType}
              onValueChange={(v) => setEntityType(v as "leads" | "legacy_deals")}
            >
              <SelectTrigger className="h-9 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="leads">Leads</SelectItem>
                  <SelectItem value="legacy_deals">Legacy deals</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>

          <Field className="min-w-60 flex-1">
            <FieldLabel className="text-xs">Spreadsheet file</FieldLabel>
            <label className="flex h-9 cursor-pointer items-center gap-2 rounded-md border px-3 text-xs focus-within:ring-2 focus-within:ring-ring hover:bg-muted/50">
              <FileSpreadsheet className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="truncate">{file ? file.name : "Select .csv or .xlsx…"}</span>
              <input
                type="file"
                accept=".csv,.xlsx"
                className="sr-only"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
            </label>
          </Field>

          <Button
            size="sm"
            disabled={!file || uploadMutation.isPending}
            onClick={() => uploadMutation.mutate()}
          >
            {uploadMutation.isPending ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <Upload data-icon="inline-start" aria-hidden="true" />
            )}
            Upload & parse
          </Button>
        </div>
      </div>

      {/* Stage 2 & 3: Mapping & Dry-run Preview */}
      {activeBatch && (
        <div className="flex flex-col gap-4 rounded-xl border bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-heading text-base font-semibold">
                2. Map columns & dry-run validation
              </h3>
              <p className="text-xs text-muted-foreground tabular-nums">
                {activeBatch.totalRows} total · {activeBatch.validRows} valid ·{" "}
                {activeBatch.errorRows} errors
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Select
                value={duplicatePolicy}
                onValueChange={(v) => setDuplicatePolicy(v as typeof duplicatePolicy)}
              >
                <SelectTrigger className="h-8 w-44 text-xs" aria-label="Duplicate handling policy">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="skip">Duplicates: Skip</SelectItem>
                    <SelectItem value="update_blanks">Duplicates: Fill blanks</SelectItem>
                    <SelectItem value="error">Duplicates: Error</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
              <Button
                size="sm"
                variant="outline"
                disabled={validateMutation.isPending}
                onClick={() => validateMutation.mutate()}
              >
                {validateMutation.isPending && <Spinner data-icon="inline-start" />}
                Run dry-run
              </Button>
              {activeBatch.errorRows > 0 && (
                <Button size="sm" variant="outline" asChild>
                  <a href={`/api/imports/${activeBatch.id}/errors`}>
                    <Download data-icon="inline-start" aria-hidden="true" />
                    Errors CSV
                  </a>
                </Button>
              )}
              <Button
                size="sm"
                disabled={
                  activeBatch.status === "committed" ||
                  activeBatch.validRows === 0 ||
                  commitMutation.isPending
                }
                onClick={() => commitMutation.mutate()}
              >
                {commitMutation.isPending ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <CheckCircle2 data-icon="inline-start" aria-hidden="true" />
                )}
                Commit {activeBatch.validRows} rows
              </Button>
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {(activeBatch.detectedHeaders ?? []).map((header) => (
              <div key={header} className="flex items-center justify-between gap-2 rounded border p-2">
                <span className="truncate text-xs font-medium">{header}</span>
                <Select
                  value={mapping[header] ?? "__ignore__"}
                  onValueChange={(v) => setMapping((prev) => ({ ...prev, [header]: v }))}
                >
                  <SelectTrigger className="h-7 w-40 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {targetFields.map((f) => (
                        <SelectItem key={f.value} value={f.value}>
                          {f.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>
            ))}
          </div>

          {activeBatch.rows && activeBatch.rows.length > 0 && (
            <div className="max-h-64 overflow-auto rounded-lg border">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="sticky top-0 border-b bg-muted">
                  <tr>
                    <th className="px-3 py-2">Row</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Details / Error</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {activeBatch.rows.slice(0, 50).map((r) => (
                    <tr key={r.id}>
                      <td className="px-3 py-1.5 tabular-nums">{r.rowNumber}</td>
                      <td className="px-3 py-1.5">
                        <Badge
                          variant={r.status === "error" ? "destructive" : "outline"}
                          className="text-[11px]"
                        >
                          {r.status}
                        </Badge>
                      </td>
                      <td className="px-3 py-1.5 text-muted-foreground">
                        {r.errorMessage || JSON.stringify(r.rawData).slice(0, 120)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Recent Batches */}
      {batchesQuery.data && batchesQuery.data.length > 0 && (
        <div className="rounded-xl border bg-card p-4">
          <h3 className="mb-2 text-sm font-medium">Recent imports</h3>
          <div className="divide-y text-xs">
            {batchesQuery.data.slice(0, 8).map((b) => (
              <button
                key={b.id}
                type="button"
                onClick={() => void loadBatch(b.id)}
                className="flex w-full items-center justify-between rounded px-2 py-2 text-left transition-colors hover:bg-muted/50"
              >
                <div>
                  <span className="font-medium">{b.fileName}</span>{" "}
                  <span className="text-muted-foreground">({b.entityType})</span>
                </div>
                <div className="flex items-center gap-3 tabular-nums">
                  <span>
                    {b.createdRows} created · {b.errorRows} errors
                  </span>
                  <Badge variant="outline">{b.status}</Badge>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
