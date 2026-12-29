-- Run on a fresh database after 001, 002 and 003 (and the auth stub when testing locally).
-- Two schools, A and B, with deliberately identical names and student codes.
\set ON_ERROR_STOP off
create or replace function as_user(uid text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claims', json_build_object('sub', uid)::text, false); end $$;

-- ---------- fixture (as superuser) ----------
insert into schools (id, code, name) values
 ('aaaaaaaa-0000-0000-0000-00000000000a','AAA','School A'), ('bbbbbbbb-0000-0000-0000-00000000000b','BBB','School B');
insert into school_settings (school_id, name, current_session) values
 ('aaaaaaaa-0000-0000-0000-00000000000a','School A','2026/2027'), ('bbbbbbbb-0000-0000-0000-00000000000b','School B','2026/2027');
insert into auth.users (id, email, email_confirmed_at)
select ('00000000-0000-0000-0000-0000000000' || n)::uuid, 'u' || n || '@x.com', now() from (values ('01'),('02'),('03'),('04'),('05'),('06'),('07'),('08'),('09'),('10'),('11'),('12')) v(n);
-- 01 ownerA 02 teacherA1 03 teacherA2 04 parentA 05 accountantA 06 delegateA (head of academics + can manage logins)
-- 07 ownerB 08 teacherB 09 parentB 10 platform owner 11 disabled teacher (A) 12 headA (no delegation)
insert into teachers (id, school_id, first_name, last_name) values
 ('11111111-0000-0000-0000-0000000000a1','aaaaaaaa-0000-0000-0000-00000000000a','Ada','One'),
 ('11111111-0000-0000-0000-0000000000a2','aaaaaaaa-0000-0000-0000-00000000000a','Ada','Two'),
 ('11111111-0000-0000-0000-0000000000a3','aaaaaaaa-0000-0000-0000-00000000000a','Gone','Teacher'),
 ('11111111-0000-0000-0000-0000000000b1','bbbbbbbb-0000-0000-0000-00000000000b','Bayo','One');
insert into classes (id, school_id, name, class_teacher_id, term_fee) values
 ('22222222-0000-0000-0000-0000000000a1','aaaaaaaa-0000-0000-0000-00000000000a','JSS 1','11111111-0000-0000-0000-0000000000a1',100000),
 ('22222222-0000-0000-0000-0000000000a2','aaaaaaaa-0000-0000-0000-00000000000a','JSS 2','11111111-0000-0000-0000-0000000000a2',120000),
 ('22222222-0000-0000-0000-0000000000b1','bbbbbbbb-0000-0000-0000-00000000000b','JSS 1','11111111-0000-0000-0000-0000000000b1',50000);   -- same class name as A
insert into subjects (id, school_id, name, code) values
 ('33333333-0000-0000-0000-0000000000a1','aaaaaaaa-0000-0000-0000-00000000000a','Maths','MTH'),
 ('33333333-0000-0000-0000-0000000000b1','bbbbbbbb-0000-0000-0000-00000000000b','Maths','MTH');   -- same subject in B
insert into students (id, school_id, student_code, first_name, last_name, gender, date_of_birth, class_id) values
 ('44444444-0000-0000-0000-0000000000a1','aaaaaaaa-0000-0000-0000-00000000000a','S1','Kemi','A1','Female','2013-01-01','22222222-0000-0000-0000-0000000000a1'),
 ('44444444-0000-0000-0000-0000000000a2','aaaaaaaa-0000-0000-0000-00000000000a','S2','Tayo','A1','Male','2013-01-01','22222222-0000-0000-0000-0000000000a1'),
 ('44444444-0000-0000-0000-0000000000a3','aaaaaaaa-0000-0000-0000-00000000000a','S3','Uche','A2','Male','2012-01-01','22222222-0000-0000-0000-0000000000a2'),
 ('44444444-0000-0000-0000-0000000000b1','bbbbbbbb-0000-0000-0000-00000000000b','S1','Bola','B1','Female','2013-01-01','22222222-0000-0000-0000-0000000000b1');   -- same code S1 as A
insert into parents (id, school_id, first_name, last_name) values
 ('55555555-0000-0000-0000-0000000000a1','aaaaaaaa-0000-0000-0000-00000000000a','Pa','Rent'),
 ('55555555-0000-0000-0000-0000000000b1','bbbbbbbb-0000-0000-0000-00000000000b','Pb','Rent');
insert into student_parents (school_id, student_id, parent_id) values
 ('aaaaaaaa-0000-0000-0000-00000000000a','44444444-0000-0000-0000-0000000000a1','55555555-0000-0000-0000-0000000000a1'),
 ('bbbbbbbb-0000-0000-0000-00000000000b','44444444-0000-0000-0000-0000000000b1','55555555-0000-0000-0000-0000000000b1');
insert into profiles (user_id, school_id, role, full_name, login_id, teacher_id, parent_id, can_manage_logins) values
 ('00000000-0000-0000-0000-000000000001','aaaaaaaa-0000-0000-0000-00000000000a','proprietor','Owner A',null,null,null,false),
 ('00000000-0000-0000-0000-000000000002','aaaaaaaa-0000-0000-0000-00000000000a','teacher','Ada One','T0001','11111111-0000-0000-0000-0000000000a1',null,false),
 ('00000000-0000-0000-0000-000000000003','aaaaaaaa-0000-0000-0000-00000000000a','teacher','Ada Two','T0002','11111111-0000-0000-0000-0000000000a2',null,false),
 ('00000000-0000-0000-0000-000000000004','aaaaaaaa-0000-0000-0000-00000000000a','parent','Pa Rent','P0001',null,'55555555-0000-0000-0000-0000000000a1',false),
 ('00000000-0000-0000-0000-000000000005','aaaaaaaa-0000-0000-0000-00000000000a','accountant','Acc A','S0001',null,null,false),
 ('00000000-0000-0000-0000-000000000006','aaaaaaaa-0000-0000-0000-00000000000a','head_of_academics','Delegate A','S0002',null,null,true),
 ('00000000-0000-0000-0000-000000000007','bbbbbbbb-0000-0000-0000-00000000000b','proprietor','Owner B',null,null,null,false),
 ('00000000-0000-0000-0000-000000000008','bbbbbbbb-0000-0000-0000-00000000000b','teacher','Bayo One','T0001','11111111-0000-0000-0000-0000000000b1',null,false),
 ('00000000-0000-0000-0000-000000000009','bbbbbbbb-0000-0000-0000-00000000000b','parent','Pb Rent','P0001',null,'55555555-0000-0000-0000-0000000000b1',false),
 ('00000000-0000-0000-0000-000000000012','aaaaaaaa-0000-0000-0000-00000000000a','head_of_school','Head A','S0003',null,null,false);
insert into profiles (user_id, school_id, role, full_name, login_id, teacher_id, disabled) values
 ('00000000-0000-0000-0000-000000000011','aaaaaaaa-0000-0000-0000-00000000000a','teacher','Gone Teacher','T0003','11111111-0000-0000-0000-0000000000a3', true);
insert into platform_admins (user_id) values ('00000000-0000-0000-0000-000000000010');

\echo '=== 1. Same names and codes in two schools are allowed (see fixture), and each user sees only their school ==='
set role authenticated;
select as_user('00000000-0000-0000-0000-000000000001'); select 'owner A: students (expect 3)', count(*) from students; select 'owner A: classes (expect 2)', count(*) from classes;
select as_user('00000000-0000-0000-0000-000000000007'); select 'owner B: students (expect 1)', count(*) from students; select 'owner B: classes (expect 1)', count(*) from classes;
select as_user('00000000-0000-0000-0000-000000000002'); select 'teacher A1: students (expect 2)', count(*) from students;
select as_user('00000000-0000-0000-0000-000000000003'); select 'teacher A2: students (expect 1)', count(*) from students;
select as_user('00000000-0000-0000-0000-000000000008'); select 'teacher B: students (expect 1)', count(*) from students;
select as_user('00000000-0000-0000-0000-000000000004'); select 'parent A: students (expect 1)', count(*) from students; select 'parent A sees teachers (expect 0)', count(*) from teachers;
select as_user('00000000-0000-0000-0000-000000000005'); select 'accountant A: students (expect 3)', count(*) from students; select 'accountant A: fees (expect 3)', count(*) from fees;
select as_user('00000000-0000-0000-0000-000000000006'); select 'head of academics A: students (expect 3)', count(*) from students; select 'head of academics: fees (expect 0)', count(*) from fees;

\echo '=== 2. Platform owner: sees the list of schools but NO school data ==='
select as_user('00000000-0000-0000-0000-000000000010');
select 'platform: schools (expect 2)', count(*) from schools;
select 'platform: students (expect 0)', count(*) from students; select 'platform: profiles (expect 0)', count(*) from profiles;
select 'platform: settings (expect 0)', count(*) from school_settings;

\echo '=== 3. Cross-school attacks (every one must fail) ==='
select as_user('00000000-0000-0000-0000-000000000001');
insert into students (student_code,first_name,last_name,gender,date_of_birth,class_id) values ('X9','Evil','Cross','Male','2013-01-01','22222222-0000-0000-0000-0000000000b1');
\echo '^ expect error: owner A creating a student in school B''s class'
insert into students (school_id,student_code,first_name,last_name,gender,date_of_birth,class_id) values ('bbbbbbbb-0000-0000-0000-00000000000b','X8','Evil','Direct','Male','2013-01-01','22222222-0000-0000-0000-0000000000b1');
\echo '^ expect RLS error: owner A writing directly into school B'
update students set first_name = 'Hacked' where id = '44444444-0000-0000-0000-0000000000b1'; \echo '^ expect 0 rows (cannot edit school B''s student)'
update school_settings set name = 'Hacked' where school_id = 'bbbbbbbb-0000-0000-0000-00000000000b'; \echo '^ expect 0 rows (cannot edit school B''s settings)'
insert into assessments (class_id,subject_id,name,type,max_score,date,term,session) values ('22222222-0000-0000-0000-0000000000a1','33333333-0000-0000-0000-0000000000b1','Mix','Test',20,current_date,'First Term','2026/2027');
\echo '^ expect error: A class with B''s subject'
select as_user('00000000-0000-0000-0000-000000000002');
insert into attendance (student_id,class_id,date,status) values ('44444444-0000-0000-0000-0000000000b1','22222222-0000-0000-0000-0000000000a1',current_date,'Present');
\echo '^ expect error: teacher A1 marking school B''s student present'
insert into attendance (student_id,class_id,date,status) values ('44444444-0000-0000-0000-0000000000a3','22222222-0000-0000-0000-0000000000a2',current_date,'Present');
\echo '^ expect RLS error: teacher A1 marking JSS 2 (not their class)'
insert into attendance (student_id,class_id,date,status) values ('44444444-0000-0000-0000-0000000000a1','22222222-0000-0000-0000-0000000000a1',current_date,'Present');
\echo '^ expect success: teacher A1 marking own class'

\echo '=== 4. Disabled login and suspended school get nothing ==='
select as_user('00000000-0000-0000-0000-000000000011'); select 'disabled teacher: students (expect 0)', count(*) from students; select 'disabled: role', app_role();
reset role;
update schools set is_active = false where id = 'bbbbbbbb-0000-0000-0000-00000000000b';
set role authenticated;
select as_user('00000000-0000-0000-0000-000000000007'); select 'owner of SUSPENDED school B: students (expect 0)', count(*) from students;
select as_user('00000000-0000-0000-0000-000000000001'); select 'school A unaffected (expect 3)', count(*) from students;
reset role; update schools set is_active = true where id = 'bbbbbbbb-0000-0000-0000-00000000000b'; set role authenticated;

\echo '=== 5. Who may manage logins, and who can read the logins list ==='
select as_user('00000000-0000-0000-0000-000000000001'); select 'owner A can_manage_logins (t)', can_manage_logins(); select 'owner A reads school profiles (expect 8)', count(*) from profiles;
select as_user('00000000-0000-0000-0000-000000000006'); select 'delegate can_manage_logins (t)', can_manage_logins(); select 'delegate reads school profiles (expect 8)', count(*) from profiles;
select as_user('00000000-0000-0000-0000-000000000012'); select 'head of school (not delegated) can_manage_logins (f)', can_manage_logins(); select 'head of school reads only own profile (expect 1)', count(*) from profiles;
select as_user('00000000-0000-0000-0000-000000000002'); select 'teacher reads only own profile (expect 1)', count(*) from profiles;
select as_user('00000000-0000-0000-0000-000000000007'); select 'owner B reads only school B profiles (expect 3)', count(*) from profiles;
\echo '--- delegation changes (only the proprietor):'
select as_user('00000000-0000-0000-0000-000000000001');
update profiles set can_manage_logins = true where user_id = '00000000-0000-0000-0000-000000000012'; \echo '^ expect 1 row: proprietor delegates to head of school'
update profiles set can_manage_logins = false where user_id = '00000000-0000-0000-0000-000000000009'; \echo '^ expect 0 rows: cannot touch school B'
select as_user('00000000-0000-0000-0000-000000000006');
update profiles set can_manage_logins = true where user_id = '00000000-0000-0000-0000-000000000005'; \echo '^ expect 0 rows: a delegate cannot delegate further'
update profiles set role = 'proprietor' where user_id = '00000000-0000-0000-0000-000000000006'; \echo '^ expect 0 rows: nobody can promote themselves'
select as_user('00000000-0000-0000-0000-000000000001');
update profiles set school_id = 'bbbbbbbb-0000-0000-0000-00000000000b' where user_id = '00000000-0000-0000-0000-000000000002'; \echo '^ expect error: cannot move a person to another school'
reset role;
update profiles set can_manage_logins = false where user_id = '00000000-0000-0000-0000-000000000012'; set role authenticated;

\echo '=== 6. School settings, fees and features are per school ==='
select as_user('00000000-0000-0000-0000-000000000001');
update school_settings set current_term = 'Second Term'; select 'A term changed; fees now (3 old + 3 new = 6)', count(*) from fees;
select as_user('00000000-0000-0000-0000-000000000007'); select 'B term still First Term', current_term from school_settings;
select as_user('00000000-0000-0000-0000-000000000001'); update school_settings set features = features || '{"assignments": false}'::jsonb; select 'A feature off', feature_on('assignments');
select as_user('00000000-0000-0000-0000-000000000007'); select 'B feature still on', feature_on('assignments');
select as_user('00000000-0000-0000-0000-000000000002'); update school_settings set name = 'x'; \echo '^ expect 0 rows (teacher cannot change settings)'

\echo '=== 7. Server-only helpers ==='
select next_login_id('aaaaaaaa-0000-0000-0000-00000000000a','T'); \echo '^ expect permission denied (only the server may allocate login IDs)'
reset role; set role service_role;
select 'service role: next T id', next_login_id('aaaaaaaa-0000-0000-0000-00000000000a','T');
select 'service role: next T id again', next_login_id('aaaaaaaa-0000-0000-0000-00000000000a','T');
select 'service role: B starts its own count', next_login_id('bbbbbbbb-0000-0000-0000-00000000000b','T');
reset role; set role authenticated;
select as_user('00000000-0000-0000-0000-000000000001'); select 'get_my_profile', get_my_profile();
select as_user('00000000-0000-0000-0000-000000000010'); select 'platform owner profile', get_my_profile() -> 'is_platform_admin' as platform, get_my_profile() -> 'role' as role;
reset role;
update schools set code = 'NEW' where id = 'aaaaaaaa-0000-0000-0000-00000000000a'; \echo '^ expect error: school code is fixed once logins exist'
delete from teachers where id = '11111111-0000-0000-0000-0000000000a1'; \echo '^ expect error: cannot delete a teacher who has a login'
