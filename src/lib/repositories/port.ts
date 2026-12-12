import type {
  AvailableSlot,
  DayAvailabilitySummary,
  SlotDiagnosis,
} from '../availability/engine';
import type {
  WhatsAppInboxSummaryDTO,
  WhatsAppReminderItemDTO,
  WhatsAppServiceWindowDTO,
  WhatsAppThreadBookingContextDTO,
  WhatsAppThreadSummaryDTO,
} from '../contracts/whatsapp';
import type {
  ClientPortalSnapshotDTO,
  PublicLoyaltySummaryDTO,
  PublicReviewDTO,
  PublicServiceDTO,
  PublicSettingsDTO,
  PublicStaffDTO,
} from '../public-dto';
import type {
  AdminRole,
  AdminUser,
  AuditAction,
  AuditLogEntry,
  AvailabilityRule,
  AvailabilitySchedule,
  Booking,
  BookingReview,
  BookingSource,
  BookingStatus,
  BookingWithRelations,
  CalendarConnection,
  CashRegisterEntry,
  ClientPackage,
  ClientProfile,
  ConsentRecord,
  Coupon,
  DateOverride,
  DemoDatabase,
  FunnelEventRecord,
  GalleryItem,
  InventoryItem,
  InventoryMovement,
  LoyaltyProgram,
  LoyaltyStamp,
  MediaAccessOwner,
  MediaAssetFolder,
  MediaAssetRecord,
  NotificationChannel,
  NotificationWorkflow,
  PaymentMethod,
  PaymentSplit,
  PaymentSplitMethod,
  PushSubscriptionRecord,
  RecurringBlock,
  SalonSettings,
  ScheduledNotification,
  ScheduledNotificationStatus,
  Service,
  ServiceCategory,
  ServiceAddon,
  ServicePackage,
  SlotHold,
  StaffMember,
  WaitlistEntry,
  WhatsAppDeliveryStatus,
  WhatsAppMessage,
  WhatsAppMessageDeliveryMode,
  WhatsAppMessageDirection,
  WhatsAppMessageSenderKind,
  WhatsAppMessageType,
  WhatsAppMonthlyUsageSummary,
  WhatsAppNotificationDeliveryStatus,
  WhatsAppTemplateConfig,
  WhatsAppTemplateTriggerKey,
  WhatsAppThread,
} from '../types';

type OutboxEventStatus = 'pending' | 'processing' | 'processed' | 'failed';

export class SlotConflictError extends Error {
  readonly code = 'SLOT_TAKEN';
  readonly suggestedSlots: AvailableSlot[];

  constructor(message: string, suggestedSlots: AvailableSlot[]) {
    super(message);
    this.name = 'SlotConflictError';
    this.suggestedSlots = suggestedSlots;
  }
}

export class PolicyError extends Error {
  readonly code: string;
  readonly suggestedSlots?: AvailableSlot[];

  constructor(code: string, message: string, suggestedSlots?: AvailableSlot[]) {
    super(message);
    this.name = 'PolicyError';
    this.code = code;
    this.suggestedSlots = suggestedSlots;
  }
}

export interface ActiveBookingRecoveryItem {
  bookingCode: string;
  serviceName: string;
  staffName: string;
  startAt: string;
  manageUrl: string;
}

export class MaxActiveBookingsError extends PolicyError {
  readonly activeBookings: ActiveBookingRecoveryItem[];

  constructor(message: string, activeBookings: ActiveBookingRecoveryItem[]) {
    super('MAX_ACTIVE_BOOKINGS', message);
    this.name = 'MaxActiveBookingsError';
    this.activeBookings = activeBookings;
  }
}

const PORT_INSTAGRAM_HANDLE_RE = /^[a-zA-Z0-9._]{1,30}$/;

export function normalizeInstagramHandle(
  raw: string | null | undefined,
): string | undefined {
  if (raw === null || raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const stripped = trimmed
    .replace(/^https?:\/\/(?:www\.)?instagram\.com\//i, '')
    .replace(/^(?:www\.)?instagram\.com\//i, '')
    .replace(/[/?#].*$/, '')
    .replace(/^@+/, '')
    .trim();
  if (!stripped || !PORT_INSTAGRAM_HANDLE_RE.test(stripped)) {
    throw new PolicyError(
      'INVALID_INSTAGRAM_HANDLE',
      'Ingresa un usuario de Instagram válido (ej. @tu.usuario).',
    );
  }
  return `@${stripped.toLowerCase()}`;
}

export interface OutboxEventRecord {
  id: string;
  eventType: string;
  payload: Record<string, unknown>;
  status: OutboxEventStatus;
  attempts: number;
  availableAt: string;
  processedAt: string | null;
  lastError: string | null;
  createdAt: string;
}

export interface PublicBootstrapData {
  settings: PublicSettingsDTO;
  categories: DemoDatabase['categories'];
  services: PublicServiceDTO[];
  addons: ServiceAddon[];
  staff: PublicStaffDTO[];
  gallery: GalleryItem[];
  reviewsSummary: {
    count: number;
    average: number;
  };
}

export interface PublicServiceReviewsData {
  studioReviews: PublicReviewDTO[];
  serviceReviews: PublicReviewDTO[];
}

export interface ClientPortalRecordData {
  client: ClientProfile | null;
  latestBooking: Pick<
    Booking,
    'clientId' | 'serviceId' | 'staffId' | 'status' | 'startAt'
  > | null;
  marketingOptIn?: boolean;
}

export interface UpsertClientPortalProfileInput {
  phoneE164: string;
  fullName: string;
  email?: string | null;
  instagramHandle?: string | null;
  birthday?: string | null;
}

export interface WhatsAppContactContextData {
  clients: ClientProfile[];
  bookings: Booking[];
}

export interface QuickSearchAvailabilityInput {
  serviceId: string;
  extraServiceIds?: string[];
  addonIds: string[];
  staffId?: string | null;
  startDate: string;
  days: number;
  limit?: number;
  sessionToken?: string | null;
  waitlistOfferToken?: string | null;
}

export interface QuickSearchAvailabilityOutput {
  service: Service;
  extraServices: Service[];
  addons: ServiceAddon[];
  totals: {
    totalDurationMinutes: number;
    subtotalCents: number;
    bufferBeforeMinutes: number;
    bufferAfterMinutes: number;
  };
  slots: AvailableSlot[];
}

export interface QueryAvailabilityInput {
  serviceId: string;
  extraServiceIds?: string[];
  addonIds: string[];
  staffId?: string | null;
  startDate: string;
  days: number;
  sessionToken?: string | null;
  ignoreBookingId?: string | null;
  waitlistOfferToken?: string | null;
}

export interface QueryAvailabilityOutput {
  service: Service;
  extraServices?: Service[];
  addons: ServiceAddon[];
  totals: {
    totalDurationMinutes: number;
    subtotalCents: number;
    bufferBeforeMinutes: number;
    bufferAfterMinutes: number;
  };
  activeStaffCount: number;
  days: DayAvailabilitySummary[];
  timezone?: string;
}

export type ValidateCouponResult =
  | { valid: false; error: string }
  | { valid: true; coupon: Coupon; discountCents: number };

export interface CreateSlotHoldInput {
  serviceId: string;
  extraServiceIds?: string[];
  addonIds: string[];
  staffId: string;
  startAt: string;
  sessionToken: string;
  waitlistOfferToken?: string | null;
}

export interface SlotHoldResult extends SlotHold {
  holdId: string;
}

export interface CreateBookingAtomicInput {
  serviceId: string;
  extraServiceIds?: string[];
  addonIds: string[];
  staffId?: string | null;
  startAt: string;
  clientName: string;
  clientPhone: string;
  clientEmail?: string | null;
  clientInstagram?: string | null;
  clientBirthday?: string | null;
  clientNotes?: string;
  internalNotes?: string | null;
  customDurationMinutes?: number | null;
  customPriceCents?: number | null;
  inspoPhotoUrl?: string | null;
  paymentProofUrl?: string | null;
  proofDeliveryMethod?: 'web_upload' | 'web_link' | 'instagram_dm' | 'none';
  privacyConsentAccepted?: boolean;
  marketingOptIn?: boolean;
  couponCode?: string | null;
  source?: BookingSource;
  sessionToken?: string | null;
  holdId?: string | null;
  waitlistOfferToken?: string | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  idempotencyKey?: string | null;
  forceConfirmed?: boolean;
  redeemClientPackageId?: string | null;
  authenticatedClientPhoneE164?: string | null;
  notifyEmail?: boolean;
  notifyWhatsapp?: boolean;
  enforceMaxActiveBookings?: boolean;
  actor?: {
    id: string;
    email: string;
    role: AdminRole;
    fullName?: string;
  };
}

export interface UpdateBookingStatusInput {
  bookingId: string;
  status: BookingStatus;
  cancellationReason?: string;
  internalNotes?: string;
  paymentMethod?: PaymentMethod;
  tipCents?: number;
  recordedBy?: string;
  actor?: {
    id: string;
    email: string;
    role: AdminRole;
    fullName?: string;
  };
  skipLoyaltyStamp?: boolean;
  skipDepositEntries?: boolean;
  skipRecordCash?: boolean;
}

export interface ManageClientBookingInput {
  token: string;
  action: 'cancel' | 'reschedule' | 'upload_proof' | 'confirm_attendance';
  reason?: string;
  newStartAt?: string;
  newStaffId?: string;
  paymentProofUrl?: string;
  speiTrackingKey?: string;
  confirmedVia?: 'email' | 'whatsapp';
}

export type NotificationDispatcher = (params: {
  notification: ScheduledNotification;
  booking: BookingWithRelations;
  settings: SalonSettings;
  whatsappServiceWindow?: WhatsAppServiceWindowDTO;
}) => Promise<{
  status: 'sent' | 'failed';
  providerMessageId: string | null;
  errorMessage: string | null;
}>;

export interface ProcessDueNotificationsResult {
  processed: number;
  sentCount: number;
  failedCount: number;
  canceledCount: number;
  skippedCount?: number;
  retriedCount?: number;
}

export interface UpdateClientNotesInput {
  clientId: string;
  fullName?: string;
  phone?: string;
  notes?: string;
  birthday?: string | null;
  email?: string | null;
  instagramHandle?: string | null;
}

export interface NearRewardClientRecord {
  clientId: string;
  fullName: string;
  phoneE164: string;
  instagramHandle: string | null;
  summary: PublicLoyaltySummaryDTO;
}

export interface InactiveClientRecord {
  clientId: string;
  fullName: string;
  phoneE164: string;
  instagramHandle: string | null;
  lastVisitAt: string | null;
  daysSinceLastVisit: number | null;
  totalVisits: number;
  lastServiceId: string | null;
  lastServiceName: string | null;
}

export interface ClientArcoExport {
  exportedAt: string;
  privacyPolicyVersion: string;
  client: ClientProfile;
  bookings: Array<{
    id: string;
    bookingCode: string;
    serviceId: string;
    extraServiceIds: string[];
    staffId: string;
    startAt: string;
    endAt: string;
    status: BookingStatus;
    source: BookingSource;
    subtotalCents: number;
    discountCents: number;
    totalPriceCents: number;
    depositAmountCents: number;
    clientNotes: string;
    createdAt: string;
  }>;
  consents: ConsentRecord[];
  loyaltySummary: PublicLoyaltySummaryDTO | null;
  paymentSplits: PaymentSplit[];
}

export interface RecordPaymentSplitsInput {
  bookingId: string;
  splits: Array<{
    method: PaymentSplitMethod;
    amountCents: number;
    tipCents?: number;
    tipStaffId?: string | null;
    reference?: string | null;
  }>;
}

export interface AwardLoyaltyStampInput {
  clientId: string;
  bookingId: string;
  programId: string;
  stampedDate: string;
}

export interface RecordConsentInput {
  clientId: string;
  bookingId?: string | null;
  policyVersion: string;
  marketingOptIn?: boolean;
}

export interface WriteAuditLogInput {
  actorId: string;
  actorEmail: string;
  actorRole: AdminRole;
  action: AuditAction;
  entityType: string;
  entityId: string;
  metadata?: Record<string, string | number | boolean | null>;
}

export interface SubmitReviewInput {
  manageToken: string;
  rating: 1 | 2 | 3 | 4 | 5;
  comment: string;
  clickedGoogleReview?: boolean;
}

export interface AdjustInventoryInput {
  itemId?: string;
  newItem?: Omit<InventoryItem, 'id' | 'updatedAt'>;
  updateItem?: {
    id: string;
    sku?: string;
    name: string;
    category: InventoryItem['category'];
    unit: string;
    minStockAlert: number;
    costCents: number;
    retailPriceCents: number;
    isForRetail: boolean;
    isActive?: boolean;
  };
  delta?: number;
  reason?: 'restock' | 'service_usage' | 'retail_sale' | 'adjustment';
  notes?: string;
  paymentMethod?: PaymentMethod;
  staffId?: string | null;
  bookingId?: string | null;
  skipCashEntry?: boolean;
  createdBy?: string;
}

export interface UpdateCashEntryInput {
  staffId?: string | null;
  entryType?: CashRegisterEntry['entryType'];
  description?: string;
  amountCents?: number;
  tipCents?: number;
  commissionCents?: number;
  paymentMethod?: PaymentMethod;
}

export interface RegisterMediaAssetInput {
  storagePath: string;
  folder: MediaAssetFolder;
  bookingId?: string | null;
  clientId?: string | null;
  contentType: string;
  sizeBytes: number;
  createdAt?: string;
}

export interface CleanupExpiredSlotHoldsResult {
  cleanedCount: number;
  dbAlive: boolean;
}

export interface ResetClientDataResult {
  clearedClients: boolean;
  restoredInventoryCount: number;
  resetAt: string;
}

export interface ListWhatsAppThreadsParams {
  filter?: 'all' | 'unread' | 'window_open' | 'failed';
  q?: string;
  phone?: string;
  clientId?: string;
  limit?: number;
  role?: AdminRole;
  staffMemberId?: string | null;
  nowMs?: number;
}

export interface GetWhatsAppThreadDetailParams {
  threadId?: string;
  phoneE164?: string;
  clientId?: string;
  role?: AdminRole;
  staffMemberId?: string | null;
  limit?: number;
  nowMs?: number;
}

export interface WhatsAppThreadDetailData {
  thread: WhatsAppThreadSummaryDTO;
  messages: WhatsAppMessage[];
  client: ClientProfile | null;
  bookings: WhatsAppThreadBookingContextDTO[];
}

export interface RecordWhatsAppMessageInput {
  phoneE164: string;
  contactName?: string | null;
  clientId?: string | null;
  bookingId?: string | null;
  notificationId?: string | null;
  direction: WhatsAppMessageDirection;
  senderKind: WhatsAppMessageSenderKind;
  senderName?: string | null;
  messageType?: WhatsAppMessageType;
  bodyText: string;
  templateName?: string | null;
  templateTriggerKey?: WhatsAppTemplateTriggerKey | null;
  templateParams?: string[];
  deliveryStatus: WhatsAppDeliveryStatus;
  deliveryMode: WhatsAppMessageDeliveryMode;
  providerMessageId?: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  assignedStaffId?: string | null;
  createdAt?: string;
}

export interface UpdateWhatsAppMessageStatusInput {
  providerMessageId?: string | null;
  messageId?: string | null;
  status: 'sent' | 'delivered' | 'read' | 'failed';
  errorCode?: string | null;
  errorMessage?: string | null;
  atIso?: string;
}

export interface ResolveRetriedWhatsAppMessageInput {
  messageId: string;
  deliveryStatus: 'sent' | 'failed';
  deliveryMode: WhatsAppMessageDeliveryMode;
  providerMessageId?: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  senderName?: string | null;
  atIso?: string;
}

export interface ListScheduledNotificationsParams {
  status?: ScheduledNotificationStatus;
  channel?: NotificationChannel;
  bookingId?: string;
  limit?: number;
  role?: AdminRole;
  staffMemberId?: string | null;
}

export interface UpdateScheduledNotificationStatusInput {
  status: ScheduledNotificationStatus;
  deliveryStatus?: WhatsAppNotificationDeliveryStatus | null;
  providerMessageId?: string | null;
  errorMessage?: string | null;
  sentAt?: string | null;
  attempts?: number;
  nextRetryAt?: string | null;
  lastAttemptAt?: string | null;
}

export interface OutboxSummary {
  pendingCount: number;
  processingCount: number;
  failedCount: number;
  processedCount: number;
}

export interface BookingsRangeFilter {
  from?: string;
  to?: string;
  staffId?: string | null;
  role?: AdminRole;
  staffMemberId?: string | null;
}

export interface AdminBookingsRangeData {
  bookings: BookingWithRelations[];
  paymentSplits: PaymentSplit[];
  cashEntries: CashRegisterEntry[];
  timezone: string;
}

export interface ExecutiveReportData {
  settings: Pick<SalonSettings, 'timezone' | 'currency'>;
  bookings: Booking[];
  services: Service[];
  staff: StaffMember[];
  schedules: AvailabilitySchedule[];
  reviews: BookingReview[];
  paymentSplits: PaymentSplit[];
  cashEntries: CashRegisterEntry[];
  funnelEvents: FunnelEventRecord[];
}

export interface ManageBookingReadBundle {
  booking: BookingWithRelations;
  settings: SalonSettings;
  extraServices: Service[];
  loyaltySummary: PublicLoyaltySummaryDTO | null;
}

export interface AdminOverviewDataParams {
  role: AdminRole;
  staffMemberId: string | null;
  whatsappMonthKey?: string;
  nowMs: number;
  scope?: 'full' | 'lite';
}

export interface AdminOverviewData {
  settings: SalonSettings;
  bookings: BookingWithRelations[];
  services: Service[];
  categories: ServiceCategory[];
  addons: ServiceAddon[];
  staff: StaffMember[];
  adminUsers: AdminUser[];
  schedules: AvailabilitySchedule[];
  dateOverrides: DateOverride[];
  calendarConnections: CalendarConnection[];
  clients: ClientProfile[];
  workflows: NotificationWorkflow[];
  notifications: ScheduledNotification[];
  gallery: GalleryItem[];
  coupons: Coupon[];
  waitlist: WaitlistEntry[];
  reviews: BookingReview[];
  inventory: InventoryItem[];
  inventoryMovements: InventoryMovement[];
  cashEntries: CashRegisterEntry[];
  paymentSplits: PaymentSplit[];
  recurringBlocks: RecurringBlock[];
  loyaltyPrograms: LoyaltyProgram[];
  loyaltyStamps: LoyaltyStamp[];
  recentAuditLogs: AuditLogEntry[];
  whatsappUsage: WhatsAppMonthlyUsageSummary;
  whatsappTemplates: WhatsAppTemplateConfig[];
  whatsappInboxSummary?: WhatsAppInboxSummaryDTO;
}

export interface CampaignAudienceData {
  settings: Pick<SalonSettings, 'name' | 'timezone'>;
  clients: ClientProfile[];
  bookings: Booking[];
  services: Array<Pick<Service, 'id' | 'name'>>;
  marketingDeclinedClientIds?: string[];
}

export interface WhatsAppRemindersSnapshotData {
  workflows: NotificationWorkflow[];
  queue: WhatsAppReminderItemDTO[];
  history: WhatsAppReminderItemDTO[];
  metrics: {
    pendingCount: number;
    sentCount: number;
    deliveredCount: number;
    readCount: number;
    failedCount: number;
    canceledCount: number;
    skippedCascadeCount: number;
    bookingsWithoutRemindersCount: number;
  };
  outboxSummary: OutboxSummary;
}

export interface DiagnoseAvailabilityInput {
  date?: string;
  serviceId?: string;
  staffId?: string | null;
  addonIds?: string[];
  extraServiceIds?: string[];
  role: AdminRole;
  staffMemberId: string | null;
}

export interface DiagnoseAvailabilityOutput {
  date: string;
  diagnosis: SlotDiagnosis[];
  recurringBlocks: RecurringBlock[];
}

export interface AdminCashDomainData {
  cashEntries: CashRegisterEntry[];
  paymentSplits: PaymentSplit[];
}

export interface AdminInventoryDomainData {
  inventory: InventoryItem[];
  inventoryMovements: InventoryMovement[];
}

export interface AdminLoyaltyDomainData {
  loyaltyProgram: LoyaltyProgram | null;
  loyaltyStamps: LoyaltyStamp[];
  coupons: Coupon[];
}

export interface AdminBrandDomainData {
  gallery: GalleryItem[];
}

export interface AdminSettingsDomainData {
  recentAuditLogs: AuditLogEntry[];
  adminUsers: AdminUser[];
}

export interface AdminIntegrationsDomainData {
  workflows: NotificationWorkflow[];
  notifications: ScheduledNotification[];
  calendarConnections: CalendarConnection[];
}

export interface SalonRepository {
  getSalonSettings(): Promise<SalonSettings>;
  getSnapshot(): Promise<Readonly<DemoDatabase>>;
  getAdminOverviewData(params: AdminOverviewDataParams): Promise<AdminOverviewData>;
  getAdminCashDomainData(params: {
    role: AdminRole;
    staffMemberId: string | null;
  }): Promise<AdminCashDomainData>;
  getAdminInventoryDomainData(): Promise<AdminInventoryDomainData>;
  getAdminLoyaltyDomainData(): Promise<AdminLoyaltyDomainData>;
  getAdminBrandDomainData(): Promise<AdminBrandDomainData>;
  getAdminSettingsDomainData(params: {
    role: AdminRole;
  }): Promise<AdminSettingsDomainData>;
  getAdminIntegrationsDomainData(params: {
    role: AdminRole;
    staffMemberId: string | null;
  }): Promise<AdminIntegrationsDomainData>;
  getCampaignAudienceData(): Promise<CampaignAudienceData>;
  getWhatsAppRemindersSnapshot(params?: {
    role?: AdminRole;
    staffMemberId?: string | null;
    nowMs?: number;
  }): Promise<WhatsAppRemindersSnapshotData>;
  getClientById(clientId: string): Promise<ClientProfile | null>;
  getBookingById(bookingId: string): Promise<BookingWithRelations | null>;
  listActiveAdminUsers(): Promise<AdminUser[]>;
  listActiveServices(limit?: number): Promise<Service[]>;
  listCashEntries(): Promise<CashRegisterEntry[]>;
  listRecurringBlocks(staffId?: string | null): Promise<RecurringBlock[]>;
  toggleRecurringBlock(id: string, isActive: boolean): Promise<RecurringBlock>;
  listStaffOverrideDates(staffId: string): Promise<string[]>;
  listStaffClientIds(staffId: string): Promise<string[]>;
  diagnoseAvailability(
    params: DiagnoseAvailabilityInput,
  ): Promise<DiagnoseAvailabilityOutput>;
  getPublicBootstrap(): Promise<PublicBootstrapData>;
  getPublicServiceBySlug(slug: string): Promise<PublicServiceDTO | null>;
  getPublicReviewsForService(
    serviceId: string | null,
  ): Promise<PublicServiceReviewsData>;
  getClientPortalRecordByPhone(phoneE164: string): Promise<ClientPortalRecordData>;
  getClientPortalSnapshotByPhone(phoneE164: string): Promise<ClientPortalSnapshotDTO>;
  upsertClientPortalProfileByPhone(
    params: UpsertClientPortalProfileInput,
  ): Promise<ClientPortalRecordData>;
  getNotificationWorkflows(): Promise<NotificationWorkflow[]>;
  findApprovedBookingPayment(
    provider: 'manual_transfer' | 'stripe' | 'mercadopago',
    providerPaymentId: string,
  ): Promise<{ bookingId: string } | null>;
  getCalendarConnectionByWatchChannelId(
    channelId: string,
  ): Promise<CalendarConnection | null>;
  staffMemberExists(staffId: string): Promise<boolean>;
  getStaffMemberById(staffId: string): Promise<StaffMember | null>;
  getWhatsAppContactContextByPhones(
    phones: string[],
  ): Promise<WhatsAppContactContextData>;
  getBookingsWithRelations(
    filter?: BookingsRangeFilter,
  ): Promise<BookingWithRelations[]>;
  getAdminBookingsRange(
    filter?: BookingsRangeFilter,
  ): Promise<AdminBookingsRangeData>;
  getExecutiveReportData(options?: {
    scopeStaffId?: string | null;
    fromDate?: string | null;
    toDate?: string | null;
  }): Promise<ExecutiveReportData>;
  getBookingByToken(token: string): Promise<BookingWithRelations | null>;
  getManageBookingReadBundle(token: string): Promise<ManageBookingReadBundle | null>;
  queryAvailability(params: QueryAvailabilityInput): Promise<QueryAvailabilityOutput>;
  quickSearchAvailability(
    params: QuickSearchAvailabilityInput,
  ): Promise<QuickSearchAvailabilityOutput>;
  getNextQuickSlots(
    serviceId: string,
    staffId?: string | null,
  ): Promise<Array<AvailableSlot & { date: string }>>;
  validateCouponCode(
    code: string,
    subtotalCents: number,
    clientId?: string | null,
  ): Promise<ValidateCouponResult>;

  createOrRefreshSlotHold(params: CreateSlotHoldInput): Promise<SlotHoldResult>;
  releaseSlotHold(sessionToken: string): Promise<void>;

  createBookingAtomic(params: CreateBookingAtomicInput): Promise<BookingWithRelations>;
  updateBookingStatus(params: UpdateBookingStatusInput): Promise<BookingWithRelations>;
  manageClientBookingAction(
    params: ManageClientBookingInput,
  ): Promise<BookingWithRelations>;

  processDueScheduledNotifications(
    dispatcher: NotificationDispatcher,
    nowMs?: number,
  ): Promise<ProcessDueNotificationsResult>;

  enqueueOutboxEvent(
    eventType: string,
    payload: Record<string, unknown>,
    availableAt?: string,
  ): Promise<OutboxEventRecord>;
  dequeueOutboxEvents(limit?: number, nowMs?: number): Promise<OutboxEventRecord[]>;
  ackOutboxEvent(id: string): Promise<void>;
  failOutboxEvent(
    id: string,
    errorMessage: string,
    retryAfterMs?: number,
  ): Promise<void>;

  updateSalonSettings(
    patch: Partial<Omit<SalonSettings, 'landingContent'>> & {
      landingContent?: Partial<SalonSettings['landingContent']>;
    },
  ): Promise<SalonSettings>;
  upsertServiceCategory(input: {
    id?: string;
    name: string;
    displayOrder?: number;
  }): Promise<ServiceCategory>;
  upsertService(
    input: Partial<Service> & {
      name: string;
      durationMinutes: number;
      priceCents: number;
    },
  ): Promise<Service>;
  upsertAddon(
    input: Partial<ServiceAddon> & {
      name: string;
      extraMinutes: number;
      extraPriceCents: number;
    },
  ): Promise<ServiceAddon>;
  saveStaffSchedule(staffId: string, rules: AvailabilityRule[]): Promise<void>;
  addDateOverride(override: Omit<DateOverride, 'id'>): Promise<DateOverride>;
  deleteDateOverride(id: string): Promise<void>;
  upsertStaffMember(input: Partial<StaffMember> & { name: string }): Promise<StaffMember>;
  upsertAdminUser(
    input: Omit<AdminUser, 'id' | 'createdAt'> & { id?: string; password?: string },
  ): Promise<AdminUser>;
  listClients(): Promise<ClientProfile[]>;
  getNearRewardClients(): Promise<NearRewardClientRecord[]>;
  getInactiveClients(inactiveDays: number): Promise<InactiveClientRecord[]>;
  getClientArcoExport(clientId: string): Promise<ClientArcoExport | null>;
  updateClientNotes(params: UpdateClientNotesInput): Promise<ClientProfile>;
  deleteClientProfile(clientId: string): Promise<ClientProfile>;
  addWaitlistEntry(
    input: Omit<WaitlistEntry, 'id' | 'status' | 'notifiedAt' | 'createdAt'>,
  ): Promise<WaitlistEntry>;
  updateWaitlistStatus(
    id: string,
    status: WaitlistEntry['status'],
  ): Promise<WaitlistEntry>;
  submitBookingReview(params: SubmitReviewInput): Promise<BookingReview>;
  upsertCoupon(
    input: Omit<Coupon, 'id' | 'usedCount' | 'createdAt'> & { id?: string },
  ): Promise<Coupon>;
  deleteCoupon(id: string): Promise<Coupon>;
  adjustInventoryItem(params: AdjustInventoryInput): Promise<InventoryItem>;
  addCashEntry(input: Omit<CashRegisterEntry, 'id' | 'occurredAt'>): Promise<CashRegisterEntry>;
  updateCashEntry(id: string, patch: UpdateCashEntryInput): Promise<CashRegisterEntry>;
  deleteCashEntry(id: string): Promise<CashRegisterEntry>;
  updateWorkflow(
    id: string,
    patch: Partial<NotificationWorkflow>,
  ): Promise<NotificationWorkflow>;
  updateCalendarConnection(
    staffId: string,
    patch: Partial<CalendarConnection>,
  ): Promise<CalendarConnection>;
  upsertGalleryItem(
    input: Omit<GalleryItem, 'id' | 'displayOrder'> & { id?: string },
  ): Promise<GalleryItem>;
  deleteGalleryItem(id: string): Promise<void>;
  recordPaymentSplits(params: RecordPaymentSplitsInput): Promise<PaymentSplit[]>;
  upsertRecurringBlock(
    input: Omit<RecurringBlock, 'id'> & { id?: string },
  ): Promise<RecurringBlock>;
  deleteRecurringBlock(id: string): Promise<void>;
  upsertLoyaltyProgram(patch: Partial<LoyaltyProgram>): Promise<LoyaltyProgram>;
  awardLoyaltyStamp(params: AwardLoyaltyStampInput): Promise<LoyaltyStamp>;
  recordConsent(params: RecordConsentInput): Promise<ConsentRecord>;
  writeAuditLog(params: WriteAuditLogInput): Promise<AuditLogEntry>;
  listAuditLogsForEntity(params: {
    entityType: string;
    entityId: string;
    limit?: number;
  }): Promise<AuditLogEntry[]>;

  registerMediaAsset(input: RegisterMediaAssetInput): Promise<MediaAssetRecord>;
  getMediaAccessOwner(storagePath: string): Promise<MediaAccessOwner | null>;
  listMediaAssetsForRetention(): Promise<MediaAssetRecord[]>;
  markMediaRetentionWarned(
    id: string,
    stage: '30d' | '7d',
    atIso?: string,
  ): Promise<MediaAssetRecord | null>;
  markMediaAssetPurged(id: string, atIso?: string): Promise<MediaAssetRecord | null>;
  getWhatsAppTemplates(): Promise<WhatsAppTemplateConfig[]>;
  updateWhatsAppTemplate(
    triggerKey: WhatsAppTemplateTriggerKey,
    patch: { templateName?: string; isActive?: boolean },
  ): Promise<WhatsAppTemplateConfig>;
  updateNotificationDeliveryByProviderId(
    providerMessageId: string,
    status: 'sent' | 'failed',
    errorMessage?: string | null,
  ): Promise<boolean>;
  getWhatsAppMonthlyUsage(monthKey?: string): Promise<WhatsAppMonthlyUsageSummary>;
  incrementWhatsAppMonthlyUsage(
    monthKey?: string,
    count?: number,
  ): Promise<WhatsAppMonthlyUsageSummary>;
  claimWebhookEventIdempotent(provider: string, eventId: string): Promise<boolean>;
  cleanupExpiredSlotHolds(nowMs?: number): Promise<CleanupExpiredSlotHoldsResult>;

  listWhatsAppThreads(
    params?: ListWhatsAppThreadsParams,
  ): Promise<{ threads: WhatsAppThreadSummaryDTO[]; summary: WhatsAppInboxSummaryDTO }>;
  getWhatsAppThreadDetail(
    params: GetWhatsAppThreadDetailParams,
  ): Promise<WhatsAppThreadDetailData | null>;
  getWhatsAppMessageById(messageId: string): Promise<WhatsAppMessage | null>;
  recordWhatsAppMessage(
    input: RecordWhatsAppMessageInput,
  ): Promise<{ thread: WhatsAppThread; message: WhatsAppMessage }>;
  resolveRetriedWhatsAppMessage(
    input: ResolveRetriedWhatsAppMessageInput,
  ): Promise<{ thread: WhatsAppThread; message: WhatsAppMessage } | null>;
  updateWhatsAppMessageStatusByProviderId(
    params: UpdateWhatsAppMessageStatusInput,
  ): Promise<{ updated: boolean; message: WhatsAppMessage | null; threadId: string | null }>;
  markWhatsAppThreadRead(threadId: string, atIso?: string): Promise<WhatsAppThread | null>;
  getWhatsAppThreadWindow(
    lookup: { threadId?: string; phoneE164?: string },
    nowMs?: number,
  ): Promise<WhatsAppServiceWindowDTO>;
  getWhatsAppUnreadSummary(params?: {
    role?: AdminRole;
    staffMemberId?: string | null;
    nowMs?: number;
  }): Promise<WhatsAppInboxSummaryDTO>;
  listScheduledNotifications(
    params?: ListScheduledNotificationsParams,
  ): Promise<WhatsAppReminderItemDTO[]>;
  getScheduledNotificationById(id: string): Promise<ScheduledNotification | null>;
  retryScheduledNotification(id: string, atIso?: string): Promise<ScheduledNotification>;
  cancelScheduledNotification(
    id: string,
    reason?: string,
  ): Promise<ScheduledNotification>;
  updateScheduledNotificationStatus(
    id: string,
    patch: UpdateScheduledNotificationStatusInput,
  ): Promise<ScheduledNotification | null>;
  updateNotificationWorkflow(
    id: string,
    patch: Partial<NotificationWorkflow>,
  ): Promise<NotificationWorkflow>;
  getOutboxSummary(): Promise<OutboxSummary>;
  drainStaleOutboxEvents(
    olderThanMs?: number,
    nowMs?: number,
  ): Promise<{ drainedCount: number }>;
  pruneOldFunnelEvents(olderThanIso: string): Promise<number>;
  resetClientOperationalData(): Promise<ResetClientDataResult>;

  listServicePackages(): Promise<ServicePackage[]>;
  upsertServicePackage(input: {
    id?: string;
    name: string;
    description?: string;
    serviceId: string;
    totalSessions: number;
    priceCents: number;
    validDays: number | null;
    isActive?: boolean;
  }): Promise<ServicePackage>;
  toggleServicePackage(packageId: string, isActive: boolean): Promise<ServicePackage>;
  listClientPackages(
    clientId?: string,
  ): Promise<
    Array<
      ClientPackage & {
        clientName: string;
        serviceName: string;
        remainingSessions: number;
        isExpired: boolean;
      }
    >
  >;
  assignClientPackage(params: {
    clientId: string;
    packageId: string;
    notes?: string;
  }): Promise<ClientPackage>;
  redeemClientPackageSession(params: {
    clientPackageId: string;
    bookingId?: string | null;
  }): Promise<ClientPackage>;
  cancelClientPackage(clientPackageId: string): Promise<ClientPackage>;
  listUnpaidDepositRescueCandidates(
    nowMs?: number,
    limit?: number,
  ): Promise<
    Array<{
      booking: BookingWithRelations;
      settings: SalonSettings;
      minutesRemaining: number;
    }>
  >;
  expireUnpaidDepositBookings(
    nowMs?: number,
    options?: { limit?: number; deadlineMs?: number },
  ): Promise<{
    expiredCount: number;
    bookingIds: string[];
  }>;
  attachBookingResultPhoto(params: {
    bookingId: string;
    resultPhotoUrl: string | null;
    publishToGallery?: boolean;
    actor?: {
      id: string;
      email: string;
      role: AdminRole;
      fullName?: string;
    };
  }): Promise<BookingWithRelations>;
  listPushSubscriptions(): Promise<PushSubscriptionRecord[]>;
  hasPushSubscriptionForAdmin(adminEmail: string): Promise<boolean>;
  upsertPushSubscription(
    input: Omit<PushSubscriptionRecord, 'id' | 'createdAt' | 'lastNotifiedAt'>,
  ): Promise<PushSubscriptionRecord>;
  deletePushSubscription(endpoint: string, adminEmail?: string): Promise<boolean>;
}
