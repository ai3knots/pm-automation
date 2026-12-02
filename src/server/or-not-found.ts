import "server-only";

import { notFound } from "next/navigation";

import { AppError } from "./errors";

/** For pages: shows the "not found" page when a record does not exist. */
export async function orNotFound<T>(promise: Promise<T>) {
  try {
    return await promise;
  } catch (error) {
    if (error instanceof AppError && error.status === 404) notFound();
    throw error;
  }
}
