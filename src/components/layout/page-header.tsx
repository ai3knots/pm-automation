import { Fragment } from "react";

import { GuardedLink } from "@/components/layout/guarded-link";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";

export type Crumb = { label: string; href?: string };

/** Where you are, what this is, and what you can do here. */
export function PageHeader({
  crumbs,
  title,
  description,
  badges,
  mark,
  actions,
  children,
}: {
  /** The way back. The last one, without a link, is this page. */
  crumbs?: Crumb[];
  title: string;
  description?: React.ReactNode;
  badges?: React.ReactNode;
  /** A picture beside the title. */
  mark?: React.ReactNode;
  actions?: React.ReactNode;
  /** Tabs or filters that sit under the title. */
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3">
      {crumbs && (
        <Breadcrumb>
          <BreadcrumbList>
            {crumbs.map((crumb, index) => (
              <Fragment key={`${crumb.label}-${index}`}>
                {index > 0 && <BreadcrumbSeparator />}
                <BreadcrumbItem className="min-w-0">
                  {crumb.href ? (
                    <BreadcrumbLink asChild>
                      <GuardedLink className="wrap-anywhere" href={crumb.href}>
                        {crumb.label}
                      </GuardedLink>
                    </BreadcrumbLink>
                  ) : (
                    <BreadcrumbPage className="wrap-anywhere">{crumb.label}</BreadcrumbPage>
                  )}
                </BreadcrumbItem>
              </Fragment>
            ))}
          </BreadcrumbList>
        </Breadcrumb>
      )}
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 items-start gap-3">
          {mark}
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="font-heading text-2xl font-semibold wrap-anywhere sm:text-3xl">
                {title}
              </h1>
              {badges}
            </div>
            {description && <div className="text-muted-foreground">{description}</div>}
          </div>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </div>
  );
}
