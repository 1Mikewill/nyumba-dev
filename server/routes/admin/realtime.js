let io = null;

export function setAdminDecisionSocketIO(socketIO) {
  io = socketIO;
}

export function emitAdminDecision(userId, kind, entityId, status) {
  if (userId && io) {
    io.to(`user:${userId}`).emit('owner:decision', { kind, entityId, status });
  }
}
