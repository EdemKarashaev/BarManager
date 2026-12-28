# Transfer report membership
`archive_id` means a sent document belongs to a downloaded reporting period;
`archived_at` means its operational document is locked. Pending receipt/sender
and disputed documents join the report without setting `archived_at`. They
remain in the restaurant's operational inbox and can change status through the
existing receipt workflow; current matrix and Excel exports exclude report
members. The original XLSX is immutable.
The inclusive report range is previous_start through new_start minus one day.
Each eligible item must be uniquely present in Google Sheets, confirmed by its
item ID, quantity, date, sender, recipient and status. Retain all future rows.
A client cannot change archive membership; the existing server-only guard is
preserved.
