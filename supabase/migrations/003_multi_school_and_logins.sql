-- ============================================================
-- CLASSLAYER — migration 003: many schools in one system + logins without email
-- Run AFTER 001 and 002. Safe on a database that already has data: existing records
-- are moved into one "default school" (see section 2). Runs as one transaction.
--
-- What changes:
--   * every record belongs to a school, and the database keeps schools apart;
--   * a person's role now comes from a `profiles` row linked to their login (not from their email),
--     so teachers, parents and staff can sign in with a School code + Login ID + password;
--   * only the proprietor needs a real email address.
-- ============================================================
begin;

-- ---------- 1. Schools ----------
create table public.schools (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9]{2,8}$'),   -- typed at sign-in; fixed once logins exist
  name text not null,
  is_active boolean not null default true,                       -- the platform owner can suspend a school
  created_at timestamptz not null default now()
);

-- ---------- 2. Keep any existing data: move it into one default school ----------
create temp table _ds (id uuid) on commit drop;
do $$
declare has_data boolean; nm text; cd text; sid uuid;
begin
  select exists (select 1 from public.user_roles) or exists (select 1 from public.teachers)
      or exists (select 1 from public.parents)    or exists (select 1 from public.classes)
      or exists (select 1 from public.subjects)   or exists (select 1 from public.students)
      or exists (select 1 from public.announcements)
    into has_data;
  if has_data then
    select name into nm from public.school_settings limit 1;
    nm := coalesce(nullif(trim(nm), ''), 'My School');
    cd := upper(substr(regexp_replace(nm, '[^A-Za-z0-9]', '', 'g'), 1, 4));
    if length(cd) < 2 then cd := 'SCH'; end if;
    insert into public.schools (code, name) values (cd, nm) returning id into sid;
    insert into _ds values (sid);
  end if;
end $$;

-- ---------- 3. People and platform tables ----------
create table public.platform_admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);

create table public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  school_id uuid not null references public.schools(id) on delete cascade,
  role text not null check (role in
    ('proprietor','head_of_school','head_of_academics','admin','accountant','teacher','parent')),
  full_name text not null default '',
  login_id text check (login_id is null or login_id ~ '^[A-Za-z0-9]{3,12}$'),   -- null = signs in with a real email
  teacher_id uuid,
  parent_id uuid,
  can_manage_logins boolean not null default false,   -- the proprietor can always manage logins
  must_change_password boolean not null default false,
  disabled boolean not null default false,
  created_at timestamptz not null default now(),
  check ((role = 'teacher') = (teacher_id is not null)),
  check ((role = 'parent') = (parent_id is not null)),
  unique (school_id, login_id)
);
create unique index profiles_teacher_key on public.profiles (teacher_id) where teacher_id is not null;
create unique index profiles_parent_key on public.profiles (parent_id) where parent_id is not null;

create table public.login_counters (
  school_id uuid not null references public.schools(id) on delete cascade,
  prefix text not null,
  last_n int not null default 0,
  primary key (school_id, prefix)
);

-- ---------- 4. Who is signed in? (replaces the email-based versions) ----------
create or replace function public.current_school_id() returns uuid
language sql stable security definer set search_path = public as $$
  select p.school_id from public.profiles p join public.schools s on s.id = p.school_id
  where p.user_id = auth.uid() and not p.disabled and s.is_active
$$;

create or replace function public.app_role() returns text
language sql stable security definer set search_path = public as $$
  select p.role from public.profiles p join public.schools s on s.id = p.school_id
  where p.user_id = auth.uid() and not p.disabled and s.is_active
$$;

create or replace function public.current_teacher_id() returns uuid
language sql stable security definer set search_path = public as $$
  select p.teacher_id from public.profiles p join public.schools s on s.id = p.school_id
  where p.user_id = auth.uid() and not p.disabled and s.is_active
$$;

create or replace function public.current_parent_id() returns uuid
language sql stable security definer set search_path = public as $$
  select p.parent_id from public.profiles p join public.schools s on s.id = p.school_id
  where p.user_id = auth.uid() and not p.disabled and s.is_active
$$;

-- May this person create / reset / disable logins? The proprietor always; others only if the proprietor allowed it.
create function public.can_manage_logins() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select p.role = 'proprietor' or p.can_manage_logins
                   from public.profiles p join public.schools s on s.id = p.school_id
                   where p.user_id = auth.uid() and not p.disabled and s.is_active), false)
$$;

create function public.is_platform_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.platform_admins a where a.user_id = auth.uid())
$$;

create or replace function public.get_my_profile() returns jsonb
language sql stable security definer set search_path = public as $$
  with me as (
    select p.*, s.name as school_name, s.code as school_code
    from public.profiles p join public.schools s on s.id = p.school_id
    where p.user_id = auth.uid() and not p.disabled and s.is_active)
  select jsonb_build_object(
    'user_id', auth.uid(),
    'email', (select u.email from auth.users u where u.id = auth.uid()),
    'role', m.role,
    'full_name', coalesce(m.full_name, ''),
    'linked_id', coalesce(m.teacher_id, m.parent_id),
    'school_id', m.school_id, 'school_name', m.school_name, 'school_code', m.school_code,
    'login_id', m.login_id,
    'can_manage_logins', coalesce(m.role = 'proprietor' or m.can_manage_logins, false),
    'must_change_password', coalesce(m.must_change_password, false),
    'is_platform_admin', public.is_platform_admin())
  from (select 1) x left join me m on true
$$;

-- A signed-in user clears their own "choose a new password" flag after changing it.
create function public.clear_must_change_password() returns void
language sql security definer set search_path = public as $$
  update public.profiles set must_change_password = false where user_id = auth.uid()
$$;

-- ---------- 5. Every table gets a school ----------
do $$
declare t text;
begin
  foreach t in array array['classes','subjects','teachers','teacher_classes','teacher_subjects','parents',
    'students','student_parents','attendance','assessments','assessment_scores','fees','payments',
    'announcements','assignments','assignment_records'] loop
    execute format('alter table public.%I add column school_id uuid references public.schools(id) on delete cascade', t);
    execute format('update public.%I set school_id = (select id from _ds)', t);
    execute format('alter table public.%I alter column school_id set not null', t);
    execute format('alter table public.%I alter column school_id set default public.current_school_id()', t);
    execute format('create index %I on public.%I (school_id)', t || '_school_idx', t);
  end loop;
end $$;

-- school settings: one row per school (was a single row with id = 1)
alter table public.school_settings add column school_id uuid references public.schools(id) on delete cascade;
update public.school_settings set school_id = (select id from _ds);
delete from public.school_settings where school_id is null;       -- fresh install: no default school is needed
alter table public.school_settings drop constraint school_settings_pkey;
alter table public.school_settings drop constraint school_settings_id_check;
alter table public.school_settings drop column id;
alter table public.school_settings add primary key (school_id);

-- ---------- 6. Move existing logins into profiles ----------
insert into public.profiles (user_id, school_id, role, full_name)
select u.id, (select id from _ds), ur.role, ur.full_name
from public.user_roles ur join auth.users u on lower(u.email) = ur.email
where u.email_confirmed_at is not null
on conflict do nothing;

insert into public.profiles (user_id, school_id, role, full_name, teacher_id)
select u.id, t.school_id, 'teacher', t.first_name || ' ' || t.last_name, t.id
from public.teachers t join auth.users u on lower(u.email) = t.email
where t.status = 'Active' and u.email_confirmed_at is not null
  and not exists (select 1 from public.profiles p where p.user_id = u.id)
on conflict do nothing;

insert into public.profiles (user_id, school_id, role, full_name, parent_id)
select u.id, p.school_id, 'parent', p.first_name || ' ' || p.last_name, p.id
from public.parents p join auth.users u on lower(u.email) = p.email
where u.email_confirmed_at is not null
  and not exists (select 1 from public.profiles x where x.user_id = u.id)
on conflict do nothing;

-- ---------- 7. Per-school uniqueness ----------
alter table public.classes  drop constraint classes_name_key,
  add constraint classes_school_name_key unique (school_id, name);
alter table public.subjects drop constraint subjects_name_key,
  drop constraint subjects_code_key,
  add constraint subjects_school_name_key unique (school_id, name),
  add constraint subjects_school_code_key unique (school_id, code);
alter table public.students drop constraint students_student_code_key,
  add constraint students_school_code_key unique (school_id, student_code);

-- teachers and parents no longer need an email address
alter table public.teachers alter column email drop not null;
drop index public.teachers_email_key;
create unique index teachers_school_email_key on public.teachers (school_id, email) where email is not null;
drop index public.parents_email_key;
create unique index parents_school_email_key on public.parents (school_id, email) where email is not null;

-- ---------- 8. Cross-school safety: relationships must stay inside one school ----------
alter table public.classes      add constraint classes_id_school_key      unique (id, school_id);
alter table public.subjects     add constraint subjects_id_school_key     unique (id, school_id);
alter table public.teachers     add constraint teachers_id_school_key     unique (id, school_id);
alter table public.parents      add constraint parents_id_school_key      unique (id, school_id);
alter table public.students     add constraint students_id_school_key     unique (id, school_id);
alter table public.assessments  add constraint assessments_id_school_key  unique (id, school_id);
alter table public.assignments  add constraint assignments_id_school_key  unique (id, school_id);
alter table public.fees         add constraint fees_id_school_key         unique (id, school_id);

create function pg_temp.drop_fk(tbl regclass, col text) returns void language plpgsql as $$
declare c record;
begin
  for c in select con.conname from pg_constraint con
           join pg_attribute a on a.attrelid = con.conrelid and a.attnum = any (con.conkey)
           where con.conrelid = tbl and con.contype = 'f' and a.attname = col loop
    execute format('alter table %s drop constraint %I', tbl, c.conname);
  end loop;
end $$;

select pg_temp.drop_fk('public.students', 'class_id');
alter table public.students add constraint students_class_fk
  foreign key (class_id, school_id) references public.classes (id, school_id) on delete restrict;

select pg_temp.drop_fk('public.classes', 'class_teacher_id');
alter table public.classes add constraint classes_teacher_fk
  foreign key (class_teacher_id, school_id) references public.teachers (id, school_id) on delete set null (class_teacher_id);

select pg_temp.drop_fk('public.teacher_classes', 'teacher_id');
select pg_temp.drop_fk('public.teacher_classes', 'class_id');
alter table public.teacher_classes
  add constraint tc_teacher_fk foreign key (teacher_id, school_id) references public.teachers (id, school_id) on delete cascade,
  add constraint tc_class_fk   foreign key (class_id, school_id)   references public.classes (id, school_id)  on delete cascade;

select pg_temp.drop_fk('public.teacher_subjects', 'teacher_id');
select pg_temp.drop_fk('public.teacher_subjects', 'subject_id');
alter table public.teacher_subjects
  add constraint ts_teacher_fk foreign key (teacher_id, school_id) references public.teachers (id, school_id) on delete cascade,
  add constraint ts_subject_fk foreign key (subject_id, school_id) references public.subjects (id, school_id) on delete cascade;

select pg_temp.drop_fk('public.student_parents', 'student_id');
select pg_temp.drop_fk('public.student_parents', 'parent_id');
alter table public.student_parents
  add constraint sp_student_fk foreign key (student_id, school_id) references public.students (id, school_id) on delete cascade,
  add constraint sp_parent_fk  foreign key (parent_id, school_id)  references public.parents (id, school_id)  on delete cascade;

select pg_temp.drop_fk('public.attendance', 'student_id');
select pg_temp.drop_fk('public.attendance', 'class_id');
alter table public.attendance
  add constraint att_student_fk foreign key (student_id, school_id) references public.students (id, school_id) on delete cascade,
  add constraint att_class_fk   foreign key (class_id, school_id)   references public.classes (id, school_id)  on delete cascade;

select pg_temp.drop_fk('public.assessments', 'class_id');
select pg_temp.drop_fk('public.assessments', 'subject_id');
alter table public.assessments
  add constraint assess_class_fk   foreign key (class_id, school_id)   references public.classes (id, school_id)  on delete cascade,
  add constraint assess_subject_fk foreign key (subject_id, school_id) references public.subjects (id, school_id) on delete cascade;

select pg_temp.drop_fk('public.assessment_scores', 'assessment_id');
select pg_temp.drop_fk('public.assessment_scores', 'student_id');
alter table public.assessment_scores
  add constraint scores_assessment_fk foreign key (assessment_id, school_id) references public.assessments (id, school_id) on delete cascade,
  add constraint scores_student_fk    foreign key (student_id, school_id)    references public.students (id, school_id)    on delete cascade;

select pg_temp.drop_fk('public.fees', 'student_id');
alter table public.fees add constraint fees_student_fk
  foreign key (student_id, school_id) references public.students (id, school_id) on delete cascade;

select pg_temp.drop_fk('public.payments', 'fee_id');
select pg_temp.drop_fk('public.payments', 'student_id');
alter table public.payments   -- RESTRICT: payments are a financial audit trail
  add constraint pay_fee_fk     foreign key (fee_id, school_id)     references public.fees (id, school_id)     on delete restrict,
  add constraint pay_student_fk foreign key (student_id, school_id) references public.students (id, school_id) on delete restrict;

select pg_temp.drop_fk('public.announcements', 'class_id');
alter table public.announcements add constraint ann_class_fk
  foreign key (class_id, school_id) references public.classes (id, school_id) on delete cascade;

select pg_temp.drop_fk('public.assignments', 'class_id');
select pg_temp.drop_fk('public.assignments', 'subject_id');
alter table public.assignments
  add constraint asg_class_fk   foreign key (class_id, school_id)   references public.classes (id, school_id)  on delete cascade,
  add constraint asg_subject_fk foreign key (subject_id, school_id) references public.subjects (id, school_id) on delete cascade;

select pg_temp.drop_fk('public.assignment_records', 'assignment_id');
select pg_temp.drop_fk('public.assignment_records', 'student_id');
alter table public.assignment_records
  add constraint asgr_assignment_fk foreign key (assignment_id, school_id) references public.assignments (id, school_id) on delete cascade,
  add constraint asgr_student_fk    foreign key (student_id, school_id)    references public.students (id, school_id)    on delete cascade;

alter table public.profiles
  add constraint profiles_teacher_fk foreign key (teacher_id, school_id) references public.teachers (id, school_id) on delete restrict,
  add constraint profiles_parent_fk  foreign key (parent_id, school_id)  references public.parents (id, school_id)  on delete restrict;

-- ---------- 9. Triggers and helpers that assumed a single school ----------
create or replace function public.feature_on(f text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select (s.features ->> f)::boolean from public.school_settings s
                   where s.school_id = public.current_school_id()), false)
$$;

create or replace function public.trg_student_fee() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.fees (school_id, student_id, term, session, amount_due, amount_paid, status)
  select new.school_id, new.id, s.current_term, s.current_session, c.term_fee, 0, public.fee_status(c.term_fee, 0)
  from public.school_settings s join public.classes c on c.id = new.class_id
  where s.school_id = new.school_id
  on conflict (student_id, term, session) do nothing;
  return new;
end $$;

create or replace function public.trg_class_fee() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.term_fee is distinct from old.term_fee then
    update public.fees f
       set amount_due = new.term_fee, status = public.fee_status(new.term_fee, f.amount_paid)
      from public.students st, public.school_settings s
     where st.id = f.student_id and st.class_id = new.id
       and s.school_id = new.school_id
       and f.term = s.current_term and f.session = s.current_session;
  end if;
  return new;
end $$;

create or replace function public.trg_school_term() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.updated_at = now();
  if new.current_term <> old.current_term or new.current_session <> old.current_session then
    insert into public.fees (school_id, student_id, term, session, amount_due, amount_paid, status)
    select st.school_id, st.id, new.current_term, new.current_session, c.term_fee, 0, public.fee_status(c.term_fee, 0)
    from public.students st join public.classes c on c.id = st.class_id
    where st.status = 'Active' and st.school_id = new.school_id
    on conflict (student_id, term, session) do nothing;
  end if;
  return new;
end $$;

-- The school code can't change once anybody has a code-based login (it is part of their sign-in).
create function public.trg_school_code_fixed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.code <> old.code and exists (select 1 from public.profiles where school_id = old.id and login_id is not null) then
    raise exception 'The school code cannot be changed after logins have been created';
  end if;
  return new;
end $$;
create trigger school_code_fixed before update on public.schools
  for each row execute function public.trg_school_code_fixed();

-- Next login number for a school ("T0001", "P0231", ...). Server-side only.
create function public.next_login_id(p_school uuid, p_prefix text) returns text
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into public.login_counters (school_id, prefix, last_n) values (p_school, p_prefix, 1)
  on conflict (school_id, prefix) do update set last_n = public.login_counters.last_n + 1
  returning last_n into n;
  return p_prefix || lpad(n::text, 4, '0');
end $$;
revoke execute on function public.next_login_id(uuid, text) from public, anon, authenticated;
grant execute on function public.next_login_id(uuid, text) to service_role;

-- ---------- 10. Access rules, rebuilt per school ----------
do $$
declare r record;
begin
  for r in select policyname, tablename from pg_policies where schemaname = 'public' loop
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

drop table public.user_roles;
drop function public.jwt_email();
drop function public.email_confirmed();

alter table public.schools        enable row level security;
alter table public.profiles       enable row level security;
alter table public.platform_admins enable row level security;
alter table public.login_counters enable row level security;   -- no policies: server only
grant select on public.schools, public.profiles to authenticated;
grant update on public.profiles to authenticated;

-- A school sees only itself. The platform owner can list schools but sees NO school data.
create policy schools_read on public.schools for select to authenticated
  using (id = public.current_school_id() or public.is_platform_admin());

create policy profiles_read_self on public.profiles for select to authenticated
  using (user_id = auth.uid());
create policy profiles_read_school on public.profiles for select to authenticated
  using (school_id = public.current_school_id() and public.can_manage_logins());
create policy profiles_update on public.profiles for update to authenticated
  using (school_id = public.current_school_id() and public.app_role() = 'proprietor')
  with check (school_id = public.current_school_id());

create policy school_read on public.school_settings for select to authenticated
  using (school_id = public.current_school_id());
create policy school_update on public.school_settings for update to authenticated
  using (school_id = public.current_school_id() and public.app_role() in ('proprietor','head_of_school','admin'))
  with check (school_id = public.current_school_id());

create policy teachers_read on public.teachers for select to authenticated
  using (school_id = public.current_school_id() and (public.sees_all() or public.app_role() = 'teacher'));
create policy teachers_write on public.teachers for all to authenticated
  using (school_id = public.current_school_id() and public.sees_all())
  with check (school_id = public.current_school_id() and public.sees_all());

create policy classes_read on public.classes for select to authenticated
  using (school_id = public.current_school_id() and (public.sees_all() or public.app_role() = 'accountant'
         or id in (select public.my_class_ids()) or id in (select public.my_children_classes())));
create policy classes_write on public.classes for all to authenticated
  using (school_id = public.current_school_id() and public.sees_all())
  with check (school_id = public.current_school_id() and public.sees_all());

create policy subjects_read on public.subjects for select to authenticated
  using (school_id = public.current_school_id() and public.app_role() is not null);
create policy subjects_write on public.subjects for all to authenticated
  using (school_id = public.current_school_id() and public.sees_all())
  with check (school_id = public.current_school_id() and public.sees_all());

create policy tc_read on public.teacher_classes for select to authenticated
  using (school_id = public.current_school_id() and (public.sees_all() or teacher_id = public.current_teacher_id()));
create policy tc_write on public.teacher_classes for all to authenticated
  using (school_id = public.current_school_id() and public.sees_all())
  with check (school_id = public.current_school_id() and public.sees_all());
create policy ts_read on public.teacher_subjects for select to authenticated
  using (school_id = public.current_school_id() and (public.sees_all() or teacher_id = public.current_teacher_id()));
create policy ts_write on public.teacher_subjects for all to authenticated
  using (school_id = public.current_school_id() and public.sees_all())
  with check (school_id = public.current_school_id() and public.sees_all());

create policy parents_read on public.parents for select to authenticated
  using (school_id = public.current_school_id() and (public.sees_all() or id = public.current_parent_id()
         or id in (select public.my_students_parent_ids())));
create policy parents_write on public.parents for all to authenticated
  using (school_id = public.current_school_id() and public.sees_all())
  with check (school_id = public.current_school_id() and public.sees_all());

-- THE rule: only school-wide roles see every student in their school.
create policy students_read on public.students for select to authenticated
  using (school_id = public.current_school_id() and (public.sees_all() or public.app_role() = 'accountant'
         or id in (select public.my_class_student_ids()) or id in (select public.my_children())));
create policy students_write on public.students for all to authenticated
  using (school_id = public.current_school_id() and public.sees_all())
  with check (school_id = public.current_school_id() and public.sees_all());

create policy sp_read on public.student_parents for select to authenticated
  using (school_id = public.current_school_id() and (public.sees_all()
         or parent_id = public.current_parent_id() or student_id in (select public.my_class_student_ids())));
create policy sp_write on public.student_parents for all to authenticated
  using (school_id = public.current_school_id() and public.sees_all())
  with check (school_id = public.current_school_id() and public.sees_all());

create policy att_write on public.attendance for all to authenticated
  using (school_id = public.current_school_id() and (public.sees_all() or class_id in (select public.my_class_ids())))
  with check (school_id = public.current_school_id() and (public.sees_all() or class_id in (select public.my_class_ids())));
create policy att_parent_read on public.attendance for select to authenticated
  using (school_id = public.current_school_id() and student_id in (select public.my_children()));

create policy assess_write on public.assessments for all to authenticated
  using (school_id = public.current_school_id() and (public.sees_all() or class_id in (select public.my_class_ids())))
  with check (school_id = public.current_school_id() and (public.sees_all() or class_id in (select public.my_class_ids())));
create policy assess_parent_read on public.assessments for select to authenticated
  using (school_id = public.current_school_id() and class_id in (select public.my_children_classes()));

create policy scores_write on public.assessment_scores for all to authenticated
  using (school_id = public.current_school_id() and (public.sees_all()
         or assessment_id in (select id from public.assessments where class_id in (select public.my_class_ids()))))
  with check (school_id = public.current_school_id() and (public.sees_all()
         or assessment_id in (select id from public.assessments where class_id in (select public.my_class_ids()))));
create policy scores_parent_read on public.assessment_scores for select to authenticated
  using (school_id = public.current_school_id() and student_id in (select public.my_children()));

create policy fees_read on public.fees for select to authenticated
  using (school_id = public.current_school_id() and (public.is_finance() or student_id in (select public.my_children())));
create policy fees_write on public.fees for all to authenticated
  using (school_id = public.current_school_id() and public.is_finance())
  with check (school_id = public.current_school_id() and public.is_finance());
create policy pay_read on public.payments for select to authenticated
  using (school_id = public.current_school_id() and (public.is_finance() or student_id in (select public.my_children())));
create policy pay_insert on public.payments for insert to authenticated
  with check (school_id = public.current_school_id() and public.is_finance());
-- no update/delete policy on payments: they are append-only

create policy ann_read on public.announcements for select to authenticated
  using (school_id = public.current_school_id() and public.app_role() is not null and (
    public.sees_all()
    or (audience = 'Staff'       and public.app_role() in ('teacher','accountant'))
    or (audience = 'Teachers'    and public.app_role() = 'teacher')
    or (audience = 'All Parents' and public.app_role() in ('teacher','accountant','parent'))
    or (audience = 'Specific Class' and (
         (public.app_role() = 'parent'  and class_id in (select public.my_children_classes()))
      or (public.app_role() = 'teacher' and class_id in (select public.my_class_ids()))))));
create policy ann_write on public.announcements for all to authenticated
  using (school_id = public.current_school_id() and public.sees_all())
  with check (school_id = public.current_school_id() and public.sees_all());

create policy asg_read on public.assignments for select to authenticated
  using (school_id = public.current_school_id() and public.feature_on('assignments') and (
    public.sees_all() or class_id in (select public.my_class_ids()) or class_id in (select public.my_children_classes())));
create policy asg_write on public.assignments for all to authenticated
  using (school_id = public.current_school_id() and public.feature_on('assignments')
         and (public.sees_all() or class_id in (select public.my_class_ids())))
  with check (school_id = public.current_school_id() and public.feature_on('assignments')
         and (public.sees_all() or class_id in (select public.my_class_ids())));
create policy asgr_read on public.assignment_records for select to authenticated
  using (school_id = public.current_school_id() and public.feature_on('assignments') and (
    public.sees_all()
    or assignment_id in (select id from public.assignments where class_id in (select public.my_class_ids()))
    or student_id in (select public.my_children())));
create policy asgr_write on public.assignment_records for all to authenticated
  using (school_id = public.current_school_id() and public.feature_on('assignments') and (public.sees_all()
    or assignment_id in (select id from public.assignments where class_id in (select public.my_class_ids()))))
  with check (school_id = public.current_school_id() and public.feature_on('assignments') and (public.sees_all()
    or assignment_id in (select id from public.assignments where class_id in (select public.my_class_ids()))));

commit;
