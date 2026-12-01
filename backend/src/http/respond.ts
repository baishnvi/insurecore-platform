import type { Request, Response } from 'express';

export interface ResponseMeta {
  requestId: string;
  [key: string]: unknown;
}

export interface PaginationMeta extends ResponseMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export function sendData<T>(
  req: Request,
  res: Response,
  data: T,
  status = 200,
  meta: Record<string, unknown> = {},
): void {
  res.status(status).json({
    data,
    meta: { requestId: req.requestId, ...meta },
  });
}

export function sendPaginated<T>(
  req: Request,
  res: Response,
  items: T[],
  pagination: { page: number; pageSize: number; total: number },
  meta: Record<string, unknown> = {},
): void {
  const totalPages =
    pagination.pageSize > 0 ? Math.ceil(pagination.total / pagination.pageSize) : 0;
  const body: { data: T[]; meta: PaginationMeta } = {
    data: items,
    meta: {
      requestId: req.requestId,
      page: pagination.page,
      pageSize: pagination.pageSize,
      total: pagination.total,
      totalPages,
      ...meta,
    },
  };
  res.status(200).json(body);
}
