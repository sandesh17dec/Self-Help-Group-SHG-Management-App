import type { Express, Request, Response, NextFunction } from "express";
import { createServer, type Server } from "node:http";
import { storage } from "./storage";

interface AuthRequest extends Request {
  currentUser?: Awaited<ReturnType<typeof storage.getUserById>>;
  currentSession?: { token: string; userId: string };
}

async function requireAuth(req: AuthRequest, res: Response, next: NextFunction) {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  const token = auth.slice(7);
  const session = await storage.getSession(token);
  if (!session) {
    return res.status(401).json({ error: "Invalid or expired session" });
  }
  const user = await storage.getUserById(session.userId);
  if (!user) {
    return res.status(401).json({ error: "User not found" });
  }
  req.currentUser = user;
  req.currentSession = session;
  next();
}

function requirePresident(req: AuthRequest, res: Response, next: NextFunction) {
  if (req.currentUser?.role !== "president") {
    return res.status(403).json({ error: "President access required" });
  }
  next();
}

function requireSameGroup(groupId: string, req: AuthRequest, res: Response, next: NextFunction) {
  if (req.currentUser?.groupId !== groupId) {
    return res.status(403).json({ error: "Access denied: different group" });
  }
  next();
}

export async function registerRoutes(app: Express): Promise<Server> {

  // ─── AUTH ───────────────────────────────────────────────────────────────────

  app.post("/api/auth/register/president", async (req, res) => {
    try {
      const { name, phone, password, village, joinDate, exitDate, groupId, groupName } = req.body;
      if (!name || !phone || !password || !village || !groupId || !groupName) {
        return res.status(400).json({ error: "Missing required fields" });
      }

      const existingGroup = await storage.getGroupByGroupId(groupId);
      if (existingGroup) {
        return res.status(409).json({ error: "groupIdTaken" });
      }
      const existingPhone = await storage.getUserByPhone(phone);
      if (existingPhone) {
        return res.status(409).json({ error: "Phone number already registered" });
      }

      const user = await storage.createUser({
        name, phone, password, village,
        joinDate: joinDate || new Date().toISOString().split("T")[0],
        exitDate,
        role: "president",
        groupId,
        status: "active",
      });

      await storage.createGroup({
        groupId,
        name: groupName,
        presidentId: user.id,
        createdAt: new Date().toISOString(),
      });

      const session = await storage.createSession(user.id);
      const group = await storage.getGroupByGroupId(groupId);
      const { password: _p, ...safeUser } = user;
      return res.status(201).json({ token: session.token, user: safeUser, group });
    } catch (e) {
      console.error(e);
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  app.post("/api/auth/register/member", async (req, res) => {
    try {
      const { name, phone, password, village, joinDate, exitDate, groupId } = req.body;
      if (!name || !phone || !password || !village || !groupId) {
        return res.status(400).json({ error: "Missing required fields" });
      }

      const group = await storage.getGroupByGroupId(groupId);
      if (!group) {
        return res.status(404).json({ error: "groupNotFound" });
      }
      const existingPhone = await storage.getUserByPhone(phone);
      if (existingPhone) {
        return res.status(409).json({ error: "Phone number already registered" });
      }

      const user = await storage.createUser({
        name, phone, password, village,
        joinDate: joinDate || new Date().toISOString().split("T")[0],
        exitDate,
        role: "member",
        groupId,
        status: "active",
      });

      const session = await storage.createSession(user.id);
      const { password: _p, ...safeUser } = user;
      return res.status(201).json({ token: session.token, user: safeUser, group });
    } catch (e) {
      console.error(e);
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  app.post("/api/auth/login", async (req, res) => {
    try {
      const { phone, password } = req.body;
      if (!phone || !password) {
        return res.status(400).json({ error: "Phone and password required" });
      }

      const user = await storage.getUserByPhone(phone);
      if (!user || user.password !== password) {
        return res.status(401).json({ error: "invalidCredentials" });
      }

      const session = await storage.createSession(user.id);
      const group = await storage.getGroupByGroupId(user.groupId);
      const { password: _p, ...safeUser } = user;
      return res.json({ token: session.token, user: safeUser, group });
    } catch (e) {
      console.error(e);
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  app.post("/api/auth/logout", requireAuth as any, async (req: AuthRequest, res) => {
    if (req.currentSession) {
      await storage.deleteSession(req.currentSession.token);
    }
    return res.json({ ok: true });
  });

  app.get("/api/auth/session", requireAuth as any, async (req: AuthRequest, res) => {
    const user = req.currentUser!;
    const group = await storage.getGroupByGroupId(user.groupId);
    const { password: _p, ...safeUser } = user;
    return res.json({ user: safeUser, group });
  });

  app.post("/api/auth/verify-password", requireAuth as any, async (req: AuthRequest, res) => {
    const { password } = req.body;
    const isValid = req.currentUser!.password === password;
    return res.json({ valid: isValid });
  });

  // ─── TREASURER MANAGEMENT ───────────────────────────────────────────────────

  app.patch("/api/groups/:groupId/treasurer", requireAuth as any, requirePresident as any, async (req: AuthRequest, res) => {
    const { groupId } = req.params;
    if (req.currentUser!.groupId !== groupId) return res.status(403).json({ error: "Access denied" });
    const { userId } = req.body;

    if (userId === null || userId === undefined) {
      const currentGroup = await storage.getGroupByGroupId(groupId);
      if (currentGroup?.treasurerId) {
        await storage.updateUser(currentGroup.treasurerId, { role: "member" });
      }
      const updated = await storage.updateGroup(groupId, { treasurerId: undefined });
      return res.json(updated);
    }

    const target = await storage.getUserById(userId);
    if (!target || target.groupId !== groupId) {
      return res.status(404).json({ error: "User not found in this group" });
    }
    if (target.role === "president") {
      return res.status(400).json({ error: "Cannot assign president as treasurer" });
    }

    const currentGroup = await storage.getGroupByGroupId(groupId);
    if (currentGroup?.treasurerId && currentGroup.treasurerId !== userId) {
      await storage.updateUser(currentGroup.treasurerId, { role: "member" });
    }

    await storage.updateUser(userId, { role: "treasurer" });
    const updated = await storage.updateGroup(groupId, { treasurerId: userId });
    return res.json(updated);
  });

  // ─── MEMBERS ────────────────────────────────────────────────────────────────

  app.get("/api/groups/:groupId/members", requireAuth as any, async (req: AuthRequest, res) => {
    const { groupId } = req.params;
    if (req.currentUser!.groupId !== groupId) {
      return res.status(403).json({ error: "Access denied" });
    }
    const members = await storage.getUsersByGroupId(groupId);
    const safe = members.map(({ password: _p, ...u }) => u);
    return res.json(safe);
  });

  app.patch("/api/members/:memberId/status", requireAuth as any, requirePresident as any, async (req: AuthRequest, res) => {
    const { memberId } = req.params;
    const { status } = req.body;
    if (!["active", "left"].includes(status)) {
      return res.status(400).json({ error: "Invalid status" });
    }
    const target = await storage.getUserById(memberId);
    if (!target || target.groupId !== req.currentUser!.groupId) {
      return res.status(404).json({ error: "Member not found" });
    }
    const updated = await storage.updateUser(memberId, { status });
    const { password: _p, ...safe } = updated!;
    return res.json(safe);
  });

  // ─── MEETINGS ───────────────────────────────────────────────────────────────

  app.get("/api/groups/:groupId/meetings", requireAuth as any, async (req: AuthRequest, res) => {
    const { groupId } = req.params;
    if (req.currentUser!.groupId !== groupId) return res.status(403).json({ error: "Access denied" });
    const meetings = await storage.getMeetingsByGroupId(groupId);
    return res.json(meetings);
  });

  app.post("/api/groups/:groupId/meetings", requireAuth as any, requirePresident as any, async (req: AuthRequest, res) => {
    const { groupId } = req.params;
    if (req.currentUser!.groupId !== groupId) return res.status(403).json({ error: "Access denied" });
    const { scheduledDate, agenda, notes } = req.body;
    if (!scheduledDate) return res.status(400).json({ error: "scheduledDate required" });
    const meeting = await storage.createMeeting({
      groupId,
      scheduledDate,
      agenda: agenda || "",
      notes: notes || "",
      attendance: [],
      status: "scheduled",
      createdBy: req.currentUser!.id,
      createdAt: new Date().toISOString(),
    });
    return res.status(201).json(meeting);
  });

  app.patch("/api/meetings/:meetingId", requireAuth as any, requirePresident as any, async (req: AuthRequest, res) => {
    const { meetingId } = req.params;
    const meeting = await storage.getMeetingById(meetingId);
    if (!meeting || meeting.groupId !== req.currentUser!.groupId) {
      return res.status(404).json({ error: "Meeting not found" });
    }
    const allowed = ["scheduledDate", "agenda", "notes", "attendance", "status"];
    const updates: any = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) updates[key] = req.body[key];
    }
    const updated = await storage.updateMeeting(meetingId, updates);
    return res.json(updated);
  });

  // ─── PAYMENTS ───────────────────────────────────────────────────────────────

  app.get("/api/groups/:groupId/payments", requireAuth as any, async (req: AuthRequest, res) => {
    const { groupId } = req.params;
    if (req.currentUser!.groupId !== groupId) return res.status(403).json({ error: "Access denied" });
    const payments = await storage.getPaymentsByGroupId(groupId);
    return res.json(payments);
  });

  app.post("/api/groups/:groupId/payments", requireAuth as any, async (req: AuthRequest, res) => {
    const { groupId } = req.params;
    if (req.currentUser!.groupId !== groupId) return res.status(403).json({ error: "Access denied" });
    const { amount, mode } = req.body;
    if (!amount || amount <= 0) return res.status(400).json({ error: "Valid amount required" });
    const paymentMode = mode === "online" ? "online" : "cash";
    const user = req.currentUser!;
    const payment = await storage.createPayment({
      groupId,
      memberId: user.id,
      memberName: user.name,
      amount: Number(amount),
      date: new Date().toISOString(),
      mode: paymentMode,
      status: paymentMode === "online" ? "pending_verification" : "pending",
    });
    return res.status(201).json(payment);
  });

  app.patch("/api/payments/:paymentId", requireAuth as any, async (req: AuthRequest, res) => {
    const { paymentId } = req.params;
    const { status } = req.body;
    const user = req.currentUser!;
    const payment = await storage.getPaymentById(paymentId);
    if (!payment) return res.status(404).json({ error: "Payment not found" });
    if (payment.groupId !== user.groupId) return res.status(403).json({ error: "Access denied" });

    if (payment.mode === "online") {
      if (user.role !== "treasurer" && user.role !== "president") {
        return res.status(403).json({ error: "Treasurer or President access required" });
      }
      if (!["confirmed", "payment_not_received"].includes(status)) {
        return res.status(400).json({ error: "Invalid status for online payment" });
      }
    } else {
      if (user.role !== "president" && user.role !== "treasurer") {
        return res.status(403).json({ error: "President or Treasurer access required" });
      }
      if (!["confirmed", "rejected"].includes(status)) {
        return res.status(400).json({ error: "Invalid status for cash payment" });
      }
    }

    const updated = await storage.updatePayment(paymentId, {
      status,
      verifiedBy: user.id,
      verifiedAt: new Date().toISOString(),
    });
    return res.json(updated);
  });

  app.put("/api/groups/:groupId/qr-code", requireAuth as any, async (req: AuthRequest, res) => {
    const { groupId } = req.params;
    const user = req.currentUser!;
    if (user.groupId !== groupId) return res.status(403).json({ error: "Access denied" });
    if (user.role !== "treasurer" && user.role !== "president") {
      return res.status(403).json({ error: "Treasurer or President access required" });
    }
    const { qrCode } = req.body;
    const updated = await storage.updateGroup(groupId, { qrCode: qrCode || undefined });
    if (!updated) return res.status(404).json({ error: "Group not found" });
    return res.json({ ok: true });
  });

  app.get("/api/groups/:groupId/qr-code", requireAuth as any, async (req: AuthRequest, res) => {
    const { groupId } = req.params;
    if (req.currentUser!.groupId !== groupId) return res.status(403).json({ error: "Access denied" });
    const group = await storage.getGroupByGroupId(groupId);
    if (!group) return res.status(404).json({ error: "Group not found" });
    return res.json({ qrCode: group.qrCode || null });
  });

  // ─── LOANS ──────────────────────────────────────────────────────────────────

  app.get("/api/groups/:groupId/loans", requireAuth as any, async (req: AuthRequest, res) => {
    const { groupId } = req.params;
    if (req.currentUser!.groupId !== groupId) return res.status(403).json({ error: "Access denied" });
    const loans = await storage.getLoansByGroupId(groupId);
    return res.json(loans);
  });

  app.post("/api/groups/:groupId/loans", requireAuth as any, async (req: AuthRequest, res) => {
    const { groupId } = req.params;
    if (req.currentUser!.groupId !== groupId) return res.status(403).json({ error: "Access denied" });
    const { amount, duration } = req.body;
    if (!amount || !duration) return res.status(400).json({ error: "Amount and duration required" });

    const settings = await storage.getGroupSettings(groupId);

    // Validate amount
    if (amount <= 0) return res.status(400).json({ error: "invalidAmount" });
    if (amount > settings.maxLoanAmount) return res.status(400).json({ error: "exceedsMaxLoan" });

    // Validate duration
    const sorted = [...settings.durationRules].sort((a, b) => a.maxAmount - b.maxAmount);
    const rule = sorted.find((r) => amount <= r.maxAmount) || sorted[sorted.length - 1];
    if (duration < rule.minDuration) return res.status(400).json({ error: "durationTooShort" });
    if (duration > rule.maxDuration) return res.status(400).json({ error: "durationTooLong" });

    const user = req.currentUser!;
    const group = await storage.getGroupByGroupId(groupId);
    const initialStatus = group?.treasurerId ? "pending_treasurer" : "pending_president";

    const loan = await storage.createLoan({
      groupId,
      memberId: user.id,
      memberName: user.name,
      resolutionNo: "",
      amount: Number(amount),
      interest: settings.interestRate,
      duration: Number(duration),
      remainingBalance: Number(amount),
      status: initialStatus,
      createdAt: new Date().toISOString(),
    });
    return res.status(201).json(loan);
  });

  app.patch("/api/loans/:loanId/treasurer-approve", requireAuth as any, async (req: AuthRequest, res) => {
    const user = req.currentUser!;
    if (user.role !== "treasurer") return res.status(403).json({ error: "Treasurer access required" });
    const { loanId } = req.params;
    const loan = await storage.getLoanById(loanId);
    if (!loan || loan.groupId !== user.groupId) return res.status(404).json({ error: "Loan not found" });
    if (loan.status !== "pending_treasurer") return res.status(400).json({ error: "Loan is not awaiting treasurer approval" });
    const updated = await storage.updateLoan(loanId, {
      status: "pending_president",
      treasurerActionBy: user.id,
      treasurerActionAt: new Date().toISOString(),
    });
    return res.json(updated);
  });

  app.patch("/api/loans/:loanId/treasurer-reject", requireAuth as any, async (req: AuthRequest, res) => {
    const user = req.currentUser!;
    if (user.role !== "treasurer") return res.status(403).json({ error: "Treasurer access required" });
    const { loanId } = req.params;
    const loan = await storage.getLoanById(loanId);
    if (!loan || loan.groupId !== user.groupId) return res.status(404).json({ error: "Loan not found" });
    if (loan.status !== "pending_treasurer") return res.status(400).json({ error: "Loan is not awaiting treasurer approval" });
    const updated = await storage.updateLoan(loanId, {
      status: "treasurer_rejected",
      treasurerActionBy: user.id,
      treasurerActionAt: new Date().toISOString(),
    });
    return res.json(updated);
  });

  app.patch("/api/loans/:loanId/approve", requireAuth as any, requirePresident as any, async (req: AuthRequest, res) => {
    const { loanId } = req.params;
    const { resolutionNo, meetingId } = req.body;
    const loan = await storage.getLoanById(loanId);
    if (!loan || loan.groupId !== req.currentUser!.groupId) {
      return res.status(404).json({ error: "Loan not found" });
    }
    if (loan.status !== "pending_president") {
      return res.status(400).json({ error: "Loan is not awaiting president approval" });
    }
    const updated = await storage.updateLoan(loanId, {
      status: "approved",
      resolutionNo: resolutionNo || "",
      meetingId,
      approvedBy: req.currentUser!.id,
      approvedAt: new Date().toISOString(),
    });
    return res.json(updated);
  });

  app.patch("/api/loans/:loanId/reject", requireAuth as any, requirePresident as any, async (req: AuthRequest, res) => {
    const { loanId } = req.params;
    const loan = await storage.getLoanById(loanId);
    if (!loan || loan.groupId !== req.currentUser!.groupId) {
      return res.status(404).json({ error: "Loan not found" });
    }
    if (loan.status !== "pending_president") {
      return res.status(400).json({ error: "Loan is not awaiting president approval" });
    }
    const updated = await storage.updateLoan(loanId, {
      status: "rejected",
      approvedBy: req.currentUser!.id,
      approvedAt: new Date().toISOString(),
    });
    return res.json(updated);
  });

  app.get("/api/loans/:loanId/repayments", requireAuth as any, async (req: AuthRequest, res) => {
    const { loanId } = req.params;
    const loan = await storage.getLoanById(loanId);
    if (!loan || loan.groupId !== req.currentUser!.groupId) {
      return res.status(404).json({ error: "Loan not found" });
    }
    const repayments = await storage.getRepaymentsByLoanId(loanId);
    return res.json(repayments);
  });

  app.post("/api/loans/:loanId/repayments", requireAuth as any, requirePresident as any, async (req: AuthRequest, res) => {
    const { loanId } = req.params;
    const { amount } = req.body;
    if (!amount || amount <= 0) return res.status(400).json({ error: "Valid amount required" });
    const loan = await storage.getLoanById(loanId);
    if (!loan || loan.groupId !== req.currentUser!.groupId) {
      return res.status(404).json({ error: "Loan not found" });
    }
    const repayment = await storage.createRepayment({
      loanId,
      amount: Number(amount),
      date: new Date().toISOString(),
      recordedBy: req.currentUser!.id,
    });
    const allRepayments = await storage.getRepaymentsByLoanId(loanId);
    const totalRepaid = allRepayments.reduce((sum, r) => sum + r.amount, 0);
    const newBalance = Math.max(0, loan.amount - totalRepaid);
    await storage.updateLoan(loanId, { remainingBalance: newBalance });
    return res.status(201).json(repayment);
  });

  app.get("/api/groups/:groupId/repayments", requireAuth as any, async (req: AuthRequest, res) => {
    const { groupId } = req.params;
    if (req.currentUser!.groupId !== groupId) return res.status(403).json({ error: "Access denied" });
    const repayments = await storage.getRepaymentsByGroupId(groupId);
    return res.json(repayments);
  });

  // ─── GROUP SETTINGS ─────────────────────────────────────────────────────────

  app.get("/api/groups/:groupId/settings", requireAuth as any, async (req: AuthRequest, res) => {
    const { groupId } = req.params;
    if (req.currentUser!.groupId !== groupId) return res.status(403).json({ error: "Access denied" });
    const settings = await storage.getGroupSettings(groupId);
    return res.json(settings);
  });

  app.put("/api/groups/:groupId/settings", requireAuth as any, requirePresident as any, async (req: AuthRequest, res) => {
    const { groupId } = req.params;
    if (req.currentUser!.groupId !== groupId) return res.status(403).json({ error: "Access denied" });
    const { interestRate, maxLoanAmount, durationRules } = req.body;
    if (interestRate === undefined || maxLoanAmount === undefined || !durationRules) {
      return res.status(400).json({ error: "Missing settings fields" });
    }
    await storage.updateGroupSettings(groupId, { interestRate, maxLoanAmount, durationRules });
    return res.json({ ok: true });
  });

  // ─── GROUP RULES ─────────────────────────────────────────────────────────────

  app.get("/api/groups/:groupId/rules", requireAuth as any, async (req: AuthRequest, res) => {
    const { groupId } = req.params;
    if (req.currentUser!.groupId !== groupId) return res.status(403).json({ error: "Access denied" });
    const rules = await storage.getGroupRules(groupId);
    return res.json({ rules });
  });

  app.put("/api/groups/:groupId/rules", requireAuth as any, requirePresident as any, async (req: AuthRequest, res) => {
    const { groupId } = req.params;
    if (req.currentUser!.groupId !== groupId) return res.status(403).json({ error: "Access denied" });
    const { rules } = req.body;
    await storage.updateGroupRules(groupId, rules || "");
    return res.json({ ok: true });
  });

  const httpServer = createServer(app);
  return httpServer;
}
