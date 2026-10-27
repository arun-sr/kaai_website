import { legalFacts, supportContact } from "@/lib/policies";
import { Tbc } from "./PolicyPage";

/** Grievance officer block required on Indian e-commerce and privacy notices. */
export function GrievanceContact() {
  const g = legalFacts.grievanceOfficer;
  return (
    <ul>
      <li>
        <strong>Grievance Officer:</strong> {g ? g.name : <Tbc>name to be confirmed</Tbc>}
      </li>
      <li>
        <strong>Email:</strong> <a href={`mailto:${g?.email ?? supportContact.email}`}>{g?.email ?? supportContact.email}</a>
      </li>
      <li>
        <strong>Phone:</strong> {g?.phone ?? supportContact.phone}
      </li>
      <li>
        <strong>Address:</strong> {legalFacts.registeredAddress ?? supportContact.address}
      </li>
    </ul>
  );
}
