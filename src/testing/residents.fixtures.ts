/* Replies captured from the Milagros backend (seed data, 2e3bd9a), for the A2 specs. Specs only. */
import type { DuplicatePair, HouseholdDetail, HouseholdRow, QueueRow, ResidentDetail, ResidentRow, VerificationDetail } from '../app/core/residents-api';

export const RESIDENTS = [
 {
  "id": "78712fa9-7646-478f-bec3-31e610f9b5ab",
  "residentNo": "MM-RES-2024-9001",
  "name": "Nicanor Sarmiento",
  "barangay": "Jamorawon",
  "barangayId": "15b15f81-cb2c-58c9-ae26-37ee718c4083",
  "purok": "Purok 2",
  "address": "Purok 2, Barangay Jamorawon, Milagros, Masbate",
  "birthdate": "1990-06-08",
  "age": 36,
  "sex": "Male",
  "civilStatus": "Married",
  "mobile": "09180009001",
  "email": "nicanor.sarmiento@example.com",
  "occupation": "Fisherman",
  "education": "High School",
  "classes": [],
  "joined": "2026-10-04T05:17:10.617Z",
  "completeness": 74,
  "status": "Unverified",
  "queue": "Pending Review",
  "blocked": false,
  "source": "Mobile App",
  "version": 1
 },
 {
  "id": "a824a0ef-f27e-446e-a23b-d8eaea101021",
  "residentNo": "MM-RES-2024-9002",
  "name": "Perlita Quiambao",
  "barangay": "Matanglad",
  "barangayId": "20617d35-ee60-5cee-8f44-2f3300ef7e27",
  "purok": "Purok 2",
  "address": "Purok 2, Barangay Matanglad, Milagros, Masbate",
  "birthdate": "2001-02-04",
  "age": 25,
  "sex": "Female",
  "civilStatus": "Single",
  "mobile": "09190009002",
  "email": "perlita.quiambao@example.com",
  "occupation": "Student",
  "education": "Senior High School",
  "classes": [
   "4Ps Beneficiary"
  ],
  "joined": "2026-10-04T05:17:10.671Z",
  "completeness": 74,
  "status": "Verified",
  "queue": "Approved",
  "blocked": false,
  "source": "Mobile App",
  "version": 1
 },
 {
  "id": "d911e3f9-dd60-44ab-a566-9d5c2a8a6dd6",
  "residentNo": "MM-RES-2024-9002-DUP",
  "name": "Perlita Quiambao",
  "barangay": "Matanglad",
  "barangayId": "20617d35-ee60-5cee-8f44-2f3300ef7e27",
  "purok": "Purok 2",
  "address": "Purok 2, Barangay Matanglad, Milagros, Masbate",
  "birthdate": "2001-02-04",
  "age": 25,
  "sex": "Female",
  "civilStatus": "Single",
  "mobile": "09190009012",
  "email": "perlita.quiambao.dup@example.com",
  "occupation": "Student",
  "education": "Senior High School",
  "classes": [],
  "joined": "2026-10-04T05:17:10.725Z",
  "completeness": 74,
  "status": "Unverified",
  "queue": "Pending Review",
  "blocked": false,
  "source": "Mobile App",
  "version": 1
 }
] as unknown as ResidentRow[];

export const RESIDENT_DETAILS = {
 "78712fa9-7646-478f-bec3-31e610f9b5ab": {
  "id": "78712fa9-7646-478f-bec3-31e610f9b5ab",
  "residentNo": "MM-RES-2024-9001",
  "name": "Nicanor Sarmiento",
  "barangay": "Jamorawon",
  "barangayId": "15b15f81-cb2c-58c9-ae26-37ee718c4083",
  "purok": "Purok 2",
  "address": "Purok 2, Barangay Jamorawon, Milagros, Masbate",
  "birthdate": "1990-06-08",
  "age": 36,
  "sex": "Male",
  "civilStatus": "Married",
  "mobile": "09180009001",
  "email": "nicanor.sarmiento@example.com",
  "occupation": "Fisherman",
  "education": "High School",
  "classes": [],
  "joined": "2026-10-04T05:17:10.617Z",
  "completeness": 74,
  "status": "Unverified",
  "queue": "Pending Review",
  "blocked": false,
  "source": "Mobile App",
  "version": 1,
  "completenessSections": {
   "overall": 74,
   "personal": 100,
   "family": 100,
   "household": 13,
   "sections": {
    "personal": "Complete",
    "family": "Complete",
    "household": "In Progress"
   }
  },
  "emergency": {
   "name": "",
   "relationship": "",
   "phone": ""
  },
  "household": {
   "barangay": "Jamorawon",
   "sitioPurok": "",
   "completeAddress": "",
   "housingOwnership": "",
   "housingType": "",
   "numberOfRooms": 0,
   "waterSource": "",
   "toiletFacility": "",
   "electricitySource": "",
   "hasInternetAccess": false,
   "monthlyIncome": "",
   "familyName": "Sarmiento"
  },
  "householdId": null,
  "photo": {
   "file_id": null,
   "next_change_allowed_at": null,
   "on_cooldown": false
  },
  "history": []
 },
 "a824a0ef-f27e-446e-a23b-d8eaea101021": {
  "id": "a824a0ef-f27e-446e-a23b-d8eaea101021",
  "residentNo": "MM-RES-2024-9002",
  "name": "Perlita Quiambao",
  "barangay": "Matanglad",
  "barangayId": "20617d35-ee60-5cee-8f44-2f3300ef7e27",
  "purok": "Purok 2",
  "address": "Purok 2, Barangay Matanglad, Milagros, Masbate",
  "birthdate": "2001-02-04",
  "age": 25,
  "sex": "Female",
  "civilStatus": "Single",
  "mobile": "09190009002",
  "email": "perlita.quiambao@example.com",
  "occupation": "Student",
  "education": "Senior High School",
  "classes": [
   "4Ps Beneficiary"
  ],
  "joined": "2026-10-04T05:17:10.671Z",
  "completeness": 74,
  "status": "Verified",
  "queue": "Approved",
  "blocked": false,
  "source": "Mobile App",
  "version": 1,
  "completenessSections": {
   "overall": 74,
   "personal": 100,
   "family": 100,
   "household": 13,
   "sections": {
    "personal": "Complete",
    "family": "Complete",
    "household": "In Progress"
   }
  },
  "emergency": {
   "name": "Rogelio Escano",
   "relationship": "Brother",
   "phone": "09190009012"
  },
  "household": {
   "barangay": "Matanglad",
   "sitioPurok": "",
   "completeAddress": "",
   "housingOwnership": "",
   "housingType": "",
   "numberOfRooms": 0,
   "waterSource": "",
   "toiletFacility": "",
   "electricitySource": "",
   "hasInternetAccess": false,
   "monthlyIncome": "",
   "familyName": "Quiambao"
  },
  "householdId": "db0b3091-5f76-43f2-85d3-d1d530561f22",
  "photo": {
   "file_id": null,
   "next_change_allowed_at": null,
   "on_cooldown": false
  },
  "history": []
 }
} as unknown as Record<string, ResidentDetail>;

export const QUEUE = [
 {
  "id": "95872a11-756a-4b8e-912c-4f37fae60766",
  "attempt": 1,
  "status": "Pending Review",
  "id_type": "Driver's license",
  "id_scan_file_id": null,
  "selfie_file_id": null,
  "submitted_at": "2026-10-04T05:17:10.617Z",
  "decided_at": null,
  "decided_by": null,
  "checks": null,
  "rejection": null,
  "source": "seed",
  "resident_id": "78712fa9-7646-478f-bec3-31e610f9b5ab",
  "resident_no": "MM-RES-2024-9001",
  "name": "Nicanor Sarmiento",
  "barangay": "Jamorawon",
  "barangay_id": "15b15f81-cb2c-58c9-ae26-37ee718c4083",
  "account_status": "Pending Review",
  "blocked": false,
  "waiting_days": 0,
  "can_review": true
 },
 {
  "id": "0e7f54e6-5239-4427-865c-8ecd360ee638",
  "attempt": 1,
  "status": "Approved",
  "id_type": "PhilSys",
  "id_scan_file_id": null,
  "selfie_file_id": null,
  "submitted_at": "2026-10-04T05:17:10.671Z",
  "decided_at": "2026-10-04T05:17:10.671Z",
  "decided_by": "Sample officer",
  "checks": {
   "details": true,
   "id_photo": true,
   "id_matches": true,
   "face": true,
   "residency": true,
   "no_duplicate": true
  },
  "rejection": null,
  "source": "seed",
  "resident_id": "a824a0ef-f27e-446e-a23b-d8eaea101021",
  "resident_no": "MM-RES-2024-9002",
  "name": "Perlita Quiambao",
  "barangay": "Matanglad",
  "barangay_id": "20617d35-ee60-5cee-8f44-2f3300ef7e27",
  "account_status": "Approved",
  "blocked": false,
  "waiting_days": null,
  "can_review": false
 },
 {
  "id": "09da51d0-faa8-42e8-9298-23ff70d42f82",
  "attempt": 1,
  "status": "Pending Review",
  "id_type": "PhilSys",
  "id_scan_file_id": null,
  "selfie_file_id": null,
  "submitted_at": "2026-10-04T05:17:10.725Z",
  "decided_at": null,
  "decided_by": null,
  "checks": null,
  "rejection": null,
  "source": "seed",
  "resident_id": "d911e3f9-dd60-44ab-a566-9d5c2a8a6dd6",
  "resident_no": "MM-RES-2024-9002-DUP",
  "name": "Perlita Quiambao",
  "barangay": "Matanglad",
  "barangay_id": "20617d35-ee60-5cee-8f44-2f3300ef7e27",
  "account_status": "Pending Review",
  "blocked": false,
  "waiting_days": 0,
  "can_review": true
 }
] as unknown as QueueRow[];

export const VERIFICATION_NICANOR = {
 "submission": {
  "id": "95872a11-756a-4b8e-912c-4f37fae60766",
  "attempt": 1,
  "status": "Pending Review",
  "id_type": "Driver's license",
  "id_scan_file_id": null,
  "selfie_file_id": null,
  "submitted_at": "2026-10-04T05:17:10.617Z",
  "decided_at": null,
  "decided_by": null,
  "checks": null,
  "rejection": null,
  "source": "seed",
  "resident_id": "78712fa9-7646-478f-bec3-31e610f9b5ab",
  "resident_no": "MM-RES-2024-9001",
  "name": "Nicanor Sarmiento",
  "barangay": "Jamorawon",
  "barangay_id": "15b15f81-cb2c-58c9-ae26-37ee718c4083",
  "account_status": "Pending Review",
  "blocked": false,
  "waiting_days": 0,
  "can_review": true
 },
 "resident": {
  "id": "78712fa9-7646-478f-bec3-31e610f9b5ab",
  "residentNo": "MM-RES-2024-9001",
  "name": "Nicanor Sarmiento",
  "barangay": "Jamorawon",
  "barangayId": "15b15f81-cb2c-58c9-ae26-37ee718c4083",
  "purok": "Purok 2",
  "address": "Purok 2, Barangay Jamorawon, Milagros, Masbate",
  "birthdate": "1990-06-08",
  "age": 36,
  "sex": "Male",
  "civilStatus": "Married",
  "mobile": "09180009001",
  "email": "nicanor.sarmiento@example.com",
  "occupation": "Fisherman",
  "education": "High School",
  "classes": [],
  "joined": "2026-10-04T05:17:10.617Z",
  "completeness": 74,
  "status": "Unverified",
  "queue": "Pending Review",
  "blocked": false,
  "source": "Mobile App",
  "version": 1
 },
 "history": [
  {
   "id": "95872a11-756a-4b8e-912c-4f37fae60766",
   "attempt": 1,
   "status": "Pending Review",
   "id_type": "Driver's license",
   "id_scan_file_id": null,
   "selfie_file_id": null,
   "submitted_at": "2026-10-04T05:17:10.617Z",
   "decided_at": null,
   "decided_by": null,
   "checks": null,
   "rejection": null,
   "source": "seed"
  }
 ],
 "checks": [
  {
   "key": "details",
   "step": "Personal details",
   "label": "The details are complete and read like a real person's"
  },
  {
   "key": "id_photo",
   "step": "Valid ID",
   "label": "The photo is sharp, with all four corners in view"
  },
  {
   "key": "id_matches",
   "step": "Valid ID",
   "label": "The name and birth date on the ID match what was typed"
  },
  {
   "key": "face",
   "step": "Face check",
   "label": "The face matches the photo on the ID"
  },
  {
   "key": "residency",
   "step": "Residency",
   "label": "Lives in the barangay at this address"
  },
  {
   "key": "no_duplicate",
   "step": "Residency",
   "label": "No other account belongs to this person"
  }
 ],
 "rejections": [
  {
   "reason": "Valid ID photo is unclear or cropped.",
   "fixes": "Retake a sharp front photo of your PhilSys ID, driver's license or UMID. Keep all four corners in the frame, with no glare."
  },
  {
   "reason": "The details typed do not match the ID.",
   "fixes": "Check your name and birth date against your ID, correct them, and submit again."
  },
  {
   "reason": "The address could not be confirmed.",
   "fixes": "Add your complete Sitio / Purok, or bring a proof of residency to your barangay hall."
  },
  {
   "reason": "Not a resident of the barangay.",
   "fixes": "Choose the barangay where you live now and submit again."
  },
  {
   "reason": "Duplicate of a verified account.",
   "fixes": "Sign in with your original account. Milagros allows one verified account per resident."
  }
 ]
} as unknown as VerificationDetail;

export const HOUSEHOLDS = [
 {
  "id": "db0b3091-5f76-43f2-85d3-d1d530561f22",
  "barangay": "Matanglad",
  "family_name": "Quiambao",
  "head_name": "Perlita Quiambao",
  "resident_no": "MM-RES-2024-9002",
  "members": 3,
  "updated_at": "2026-10-04T05:17:10.960Z"
 }
] as unknown as HouseholdRow[];

export const HOUSEHOLD = {
 "id": "db0b3091-5f76-43f2-85d3-d1d530561f22",
 "barangay": "Matanglad",
 "barangay_id": "20617d35-ee60-5cee-8f44-2f3300ef7e27",
 "address": "Purok 2, Barangay Matanglad, Milagros, Masbate",
 "purok": "Purok 2",
 "head": {
  "account_id": "a824a0ef-f27e-446e-a23b-d8eaea101021",
  "resident_no": "MM-RES-2024-9002",
  "name": "Perlita Quiambao"
 },
 "info": {
  "housing_ownership": null,
  "housing_type": null,
  "number_of_rooms": null,
  "water_source": null,
  "toilet_facility": null,
  "electricity_source": null,
  "has_internet_access": null,
  "monthly_income": null
 },
 "families": [
  {
   "id": "ce0bcb33-1db4-41cd-a765-59ac80a8bd90",
   "family_name": "Quiambao",
   "head_name": "Perlita Quiambao",
   "members": [
    {
     "id": "c2725508-9016-4948-ada4-7ab110643a3e",
     "full_name": "Anselmo Quiambao",
     "relationship_to_head": "Father",
     "sex": null,
     "birthdate": null,
     "age": null,
     "civil_status": null,
     "occupation": "Construction Worker",
     "educational_attainment": null,
     "classes": [],
     "linked_account_id": null
    },
    {
     "id": "3f0c7315-a53c-4d01-a2a9-4f44f4dc94c1",
     "full_name": "Lourdes Quiambao",
     "relationship_to_head": "Mother",
     "sex": null,
     "birthdate": null,
     "age": null,
     "civil_status": null,
     "occupation": "Sari-Sari Store Vendor",
     "educational_attainment": null,
     "classes": [],
     "linked_account_id": null
    }
   ]
  }
 ],
 "other_families": [],
 "counts": {
  "families": 1,
  "residents": 3
 },
 "updated_at": "2026-10-04T05:17:10.960Z"
} as unknown as HouseholdDetail;

export const DUPLICATES = [
 {
  "id": "1265e250-65a2-4677-bbc6-bf875ef0708e",
  "ref": "DUP-0001",
  "barangay": "Matanglad",
  "status": "open",
  "resolution": null,
  "outcome": "",
  "match": {
   "rule": "name_birthdate_barangay",
   "fields": [
    "name",
    "birthdate",
    "barangay"
   ],
   "score": 100
  },
  "detected_by": "scan",
  "detected_at": "2026-10-04T05:17:10.964Z",
  "citizen_response": null,
  "sides": [
   {
    "account_id": "a824a0ef-f27e-446e-a23b-d8eaea101021",
    "resident_no": "MM-RES-2024-9002",
    "name": "Perlita Quiambao",
    "kind": "Verified since 2026-10-04",
    "verified": true,
    "status": "Approved",
    "blocked": false,
    "fields": [
     [
      "Birthday",
      "2001-02-04"
     ],
     [
      "Address",
      "Purok 2, Matanglad"
     ],
     [
      "Mobile",
      "09XX XXX 9002"
     ],
     [
      "ID shown",
      "PhilSys"
     ]
    ]
   },
   {
    "account_id": "d911e3f9-dd60-44ab-a566-9d5c2a8a6dd6",
    "resident_no": "MM-RES-2024-9002-DUP",
    "name": "Perlita Quiambao",
    "kind": "Second sign-up, 2026-10-04",
    "verified": false,
    "status": "Pending Review",
    "blocked": false,
    "fields": [
     [
      "Birthday",
      "2001-02-04"
     ],
     [
      "Address",
      "Purok 2, Matanglad"
     ],
     [
      "Mobile",
      "09XX XXX 9012"
     ],
     [
      "ID shown",
      "PhilSys"
     ]
    ]
   }
  ],
  "same": [
   true,
   true,
   false,
   true
  ],
  "can_reopen": false,
  "merged_request_ids": [],
  "history": [
   {
    "what": "Flagged as a possible duplicate (name, birthdate, barangay match).",
    "by": "System",
    "at": "2026-10-04T05:17:10.964Z"
   }
  ],
  "version": 1
 }
] as unknown as DuplicatePair[];
