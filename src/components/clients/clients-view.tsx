"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";

import { CreateDialog } from "@/components/create-dialog";
import { FormError } from "@/components/form-fields";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { api } from "@/lib/api";
import type { ClientDto } from "@/lib/domain";

import { ClientForm } from "./client-form";

export function ClientsView({ initialClients }: { initialClients: ClientDto[] }) {
  const { data: clients, error } = useQuery({
    queryKey: ["clients"],
    queryFn: () => api<ClientDto[]>("/clients"),
    initialData: initialClients,
  });

  return (
    <div className="grid gap-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Clients</h1>
        <CreateDialog title="New client">{(close) => <ClientForm onSaved={close} />}</CreateDialog>
      </div>
      <FormError error={error} />
      {clients.length === 0 ? (
        <p className="text-muted-foreground">No clients yet.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Email</TableHead>
              <TableHead>Phone</TableHead>
              <TableHead>Preferred channel</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {clients.map((client) => (
              <TableRow key={client.id}>
                <TableCell className="font-medium">
                  <Link className="hover:underline" href={`/clients/${client.id}`}>
                    {client.name}
                  </Link>
                </TableCell>
                <TableCell>{client.email ?? "—"}</TableCell>
                <TableCell>{client.phone ?? "—"}</TableCell>
                <TableCell>{client.preferredChannel ?? "—"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
