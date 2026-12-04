-- 0003 — Allow retiring operator accounts from the trusted system context only (default-account provisioning
-- removes accounts of retired demo directories). Interactive sessions can never delete operators; administrators
-- deactivate accounts instead, which preserves their history.
GRANT DELETE ON operators TO aegis_app;
CREATE POLICY op_delete ON operators FOR DELETE USING (aegis_role() = 'system');
