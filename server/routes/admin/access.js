// What the signed-in admin may do, so the dashboard can show only the sections
// they can use. The server still checks every request (server/adminPolicy.js);
// this only decides what is drawn.
import { Router } from 'express';
import { ALL_ADMIN_PERMISSIONS } from '../../../shared/permissions.js';
import { isOwnerUser } from '../../owner.js';

const router = Router();

router.get('/access', (req, res) => {
  const owner = isOwnerUser(req.user);
  res.json({ is_owner: owner, permissions: owner ? ALL_ADMIN_PERMISSIONS : req.user.access.permissions });
});

export default router;
