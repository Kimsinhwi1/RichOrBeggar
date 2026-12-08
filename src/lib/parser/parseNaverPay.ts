import type { OrderItem } from '../types';
import type { ExtractConfig, NaverPayConfig } from '../selectors/schema';
import { naverPayConfig } from '../naverpay/config';
import { getByPath, toNumber, toText, epochToISODate } from './fields';
import { extractJson } from './nextData';
import type { ParseResult, ParseError, ParseOptions } from './parseOrders';

// 네이버페이 결제내역 페이지 HTML → OrderItem[]. 쿠팡 파서와 같은 결과 형식(ParseResult)을
// 돌려줘서 같은 수집 엔진(crawlOrders)을 그대로 쓴다. 경로는 설정에서만 온다.
//
// 실측(2026-12, 714건)으로 정한 규칙:
//  - 취소: 상태 코드로 판별. "취소완료"는 restAmount가 원금 그대로라 금액으론 판별 불가.
//  - 부분취소: restAmount(남은 금액)가 실제 지출.
//  - 충전(CHARGE): 지출 아님 — 수집하지 않는다(충전한 돈으로 산 물건과 이중 집계 방지).

function aborted(message: string): ParseResult {
  return {
    items: [], orderCount: 0, totalAttempted: 0, failedCount: 0, failureRate: 1, duplicatesSkipped: 0,
    aborted: true, pageInfo: { hasNext: false, nextPageIndex: null }, errors: [{ orderIndex: -1, message }],
  };
}

/** queries 배열에서 결제내역 쿼리의 페이지 데이터를 이름으로 찾는다. */
function findPageData(json: unknown, np: NaverPayConfig): Record<string, unknown> | null {
  const queries = getByPath(json, np.queriesPath);
  if (!Array.isArray(queries)) return null;
  const q = queries.find((x) => Array.isArray(getByPath(x, 'queryKey')) && getByPath(x, 'queryKey.0') === np.listQueryKey);
  const data = q ? getByPath(q, np.pageDataPath) : null;
  return data && typeof data === 'object' ? (data as Record<string, unknown>) : null;
}

function buildItem(raw: unknown, np: NaverPayConfig, collectedAt: string): OrderItem | null {
  const f = np.item;
  const id = toText(getByPath(raw, f.id));
  const productName = toText(getByPath(raw, f.productName));
  const price = toNumber(getByPath(raw, f.price));
  if (!id || !productName || price == null) return null;

  const statusName = toText(getByPath(raw, f.statusName));
  const canceled = np.canceledStatuses.includes(statusName);
  const rest = toNumber(getByPath(raw, f.restAmount));
  const amount = np.partialStatuses.includes(statusName) && rest != null ? rest : price;
  const payMeans = toText(getByPath(raw, f.payMeans));

  return {
    id: `naverpay-${id}`,
    platform: 'naverpay',
    merchant: toText(getByPath(raw, f.merchant)) || '네이버페이',
    payMethod: np.payMeansLabels[payMeans] ?? undefined,
    profile: '',
    orderId: `np-${toText(getByPath(raw, f.payId)) || id}`,
    orderedAt: epochToISODate(getByPath(raw, f.date)) ?? '',
    productName,
    quantity: 1,
    unitPrice: amount,
    totalPrice: amount,
    shippingFee: 0,
    status: toText(getByPath(raw, f.statusText)) || statusName,
    canceled,
    category: null,
    categorySource: null,
    collectedAt,
  };
}

export function parseNaverPay(html: string, cfg: ExtractConfig, options: ParseOptions = {}): ParseResult {
  const np = naverPayConfig(cfg);
  if (!np.verified) return aborted('네이버페이 설정이 아직 검증되지 않았습니다.');
  const json = extractJson(html, np.scriptId);
  if (json == null) return aborted(`#${np.scriptId} 데이터를 찾지 못했습니다. 네이버페이 화면이 변경됐을 수 있습니다.`);
  const data = findPageData(json, np);
  const rawItems = data ? data.items : null;
  if (!data || !Array.isArray(rawItems)) return aborted(`결제내역(${np.listQueryKey})을 찾지 못했습니다.`);

  const collectedAt = options.collectedAt ?? new Date().toISOString();
  const items: OrderItem[] = [];
  const errors: ParseError[] = [];
  let excluded = 0;
  rawItems.forEach((raw, i) => {
    if (np.excludedServiceTypes.includes(toText(getByPath(raw, np.item.serviceType)))) { excluded += 1; return; }
    const item = buildItem(raw, np, collectedAt);
    if (item) items.push(item);
    else errors.push({ orderIndex: i, message: '필수 필드(번호/상품명/금액) 추출 실패' });
  });

  const totalAttempted = rawItems.length - excluded;
  const failureRate = totalAttempted === 0 ? 0 : errors.length / totalAttempted;
  const cur = toNumber(data.curPage) ?? 1;
  const total = toNumber(data.totalPage) ?? cur;
  return {
    items,
    orderCount: rawItems.length,
    totalAttempted,
    failedCount: errors.length,
    failureRate,
    duplicatesSkipped: 0,
    aborted: (totalAttempted > 0 && items.length === 0) || failureRate > (options.abortThreshold ?? 0.3),
    pageInfo: { hasNext: cur < total, nextPageIndex: cur < total ? cur + 1 : null },
    totalPages: total,
    errors,
  };
}
