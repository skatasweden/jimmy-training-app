-- Program category: a coach-chosen short label (e.g. "Skidor", "Simning", "Allsidig") used as a
-- filter chip on the program list pages. Free text, org vocabulary emerges from usage — no
-- separate category table. Validation lives in server/program/validate.ts (trim, max 40); this
-- CHECK only refuses what slips past.
alter table programs
  add column category text
    constraint programs_category_length check (category is null or char_length(category) between 1 and 40);

comment on column programs.category is 'Coach-chosen short category label (e.g. Skidor); null = uncategorised.';
