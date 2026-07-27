export type UserRole = "admin" | "reception" | "clinic";

export type RequestStatus =
  | "draft"
  | "created"
  | "sent_to_clinic"
  | "in_progress"
  | "ready"
  | "delivered"
  | "cancelled";

export type User = {
  id: string;
  role: UserRole;
  name: string;
  maxUserId?: string;
  clinicId?: string;
  active: boolean;
  createdAt: string;
};

export type Clinic = {
  id: string;
  name: string;
  active: boolean;
  createdAt: string;
};

export type ServiceFieldDefinition = {
  key: string;
  label: string;
  type: "text" | "checkbox" | "checkboxGroup";
  options?: string[];
  required?: boolean;
  important?: boolean;
  visibleWhen?: {
    field: string;
    equals: boolean | string;
  };
  requiredWhen?: {
    field: string;
    equals: boolean | string;
  };
};

export type ServiceDocumentDefinition = {
  key: string;
  label: string;
  required?: boolean;
  requiredWhen?: {
    field: string;
    equals: boolean | string;
  };
};

export type Service = {
  id: string;
  clinicId: string;
  clinicIds: string[];
  name: string;
  purchasePrice: number;
  salePrice: number;
  fields: ServiceFieldDefinition[];
  documents: ServiceDocumentDefinition[];
  active: boolean;
  createdAt: string;
};

export type RequestDocument = {
  id: string;
  requestId: string;
  key: string;
  label: string;
  fileName: string;
  mimeType: string;
  size: number;
  storagePath: string;
  createdAt: string;
};

export type RequestCard = {
  id: string;
  localId?: string;
  number: string;
  patientName: string;
  patientPhone?: string;
  clinicId: string;
  serviceId?: string;
  status: RequestStatus;
  fields: Record<string, unknown>;
  documents: RequestDocument[];
  comment?: string;
  clientPaidAt?: string;
  clinicPaidAt?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  syncedAt?: string;
  editedAt?: string;
};

export type Payment = {
  id: string;
  clinicId: string;
  amount: number;
  comment?: string;
  paidAt: string;
  createdBy: string;
};
