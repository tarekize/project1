import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { User } from "@supabase/supabase-js";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Users, GraduationCap, Settings, Search, LogOut, User as UserIcon, BookOpen } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { formatTime } from "@/hooks/useTimeTracking";
import { Button } from "@/components/ui/button";
import { getChapterContentByTitle, mathSecondeChapters } from "@/data/mathSecondeChapters";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

interface Profile {
  id: string;
  full_name: string | null;
  avatar_url: string | null;
  role: 'student' | 'parent' | 'teacher' | 'admin' | 'editeur' | 'reviseur';
  school_level: string | null;
  email: string | null;
}

const Dashboard = () => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");

  const [totalByType, setTotalByType] = useState<Record<string, number>>({});
  const [totalTime, setTotalTime] = useState<number>(0);
  const [quizAccuracy, setQuizAccuracy] = useState<number | null>(null);
  const [dailySeries, setDailySeries] = useState<number[]>([]);
  const [chapterRows, setChapterRows] = useState<any[]>([]);

  useEffect(() => {
    let subscription: any;

    const init = async () => {
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();

        if (!session) {
          navigate('/auth');
          return;
        }

        setUser(session.user);
        const prof = await fetchProfile(session.user.id);
        await fetchStats(session.user.id, prof?.school_level);

        const { data } = supabase.auth.onAuthStateChange(async (_event, newSession) => {
          if (!newSession) {
            navigate('/auth');
            return;
          }
          setUser(newSession.user);
          const p = await fetchProfile(newSession.user.id);
          await fetchStats(newSession.user.id, p?.school_level);
        });

        subscription = data?.subscription;
      } catch (err) {
        console.error('init auth error', err);
      }
    };

    init();

    return () => {
      try {
        subscription?.unsubscribe?.();
      } catch (e) {
        // noop
      }
    };
  }, [navigate]);

  const fetchProfile = async (userId: string) => {
    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', userId)
        .single();

      if (error) throw error;
      setProfile(data);
      return data;
    } catch (error: any) {
      toast({
        title: "Erreur",
        description: error.message,
        variant: "destructive",
      });
      return null;
    } finally {
      setLoading(false);
    }
  };

  // Récupère les statistiques pour le tableau de bord
  const fetchStats = async (userId: string, schoolLevel?: string) => {
    try {
      const { data: timesData } = await supabase
        .from("time_tracking")
        .select("content_type, time_spent_seconds, updated_at, chapter_id, content_id")
        .eq("user_id", userId);

      let totals: Record<string, number> = {};
      let total = 0;
      const byDate: Record<string, number> = {};

      if (timesData) {
        timesData.forEach((row: any) => {
          const ct = row.content_type || "other";
          const seconds = row.time_spent_seconds || 0;
          totals[ct] = (totals[ct] || 0) + seconds;
          total += seconds;

          const d = row.updated_at ? new Date(row.updated_at).toISOString().split("T")[0] : new Date().toISOString().split("T")[0];
          byDate[d] = (byDate[d] || 0) + seconds;
        });
      }

      const series: number[] = [];
      for (let i = 13; i >= 0; i--) {
        const dt = new Date();
        dt.setDate(dt.getDate() - i);
        const key = dt.toISOString().split("T")[0];
        series.push(byDate[key] || 0);
      }

      setTotalByType(totals);
      setTotalTime(total);
      setDailySeries(series);

      // Récupérer les soumissions de quiz de l'utilisateur (pour taux par chapitre si possible)
      const { data: subs } = await supabase
        .from("quiz_submissions")
        .select("question_id,is_correct")
        .eq("user_id", userId);

      if (subs && subs.length > 0) {
        const correct = subs.filter((s: any) => s.is_correct).length;
        setQuizAccuracy(correct / subs.length);
      } else {
        setQuizAccuracy(null);
      }

      // Récupérer les tentatives d'examen pour la matière (proxy si pas de soumissions par chapitre)
      const { data: exams } = await supabase
        .from("exam_attempts")
        .select("score,total_questions,subject_id")
        .eq("user_id", userId);

      // trouver le sujet math pour fallback
      const { data: mathSubj } = await supabase.from("subjects").select("id,name").ilike("name", "%math%").limit(1).maybeSingle();
      const mathSubjectId = mathSubj?.id;

      let subjectAvg: number | null = null;
      if (exams && exams.length > 0 && mathSubjectId) {
        const relatedExams = exams.filter((e: any) => e.subject_id === mathSubjectId);
        if (relatedExams.length > 0) {
          const totalCorrect = relatedExams.reduce((s: number, r: any) => s + (r.score || 0), 0);
          const totalQ = relatedExams.reduce((s: number, r: any) => s + (r.total_questions || 0), 0);
          if (totalQ > 0) subjectAvg = totalCorrect / totalQ;
        }
      }

      // Construire les lignes par chapitre (utilise les chapitres présents dans time_tracking)
      const chapterIds = Array.from(new Set((timesData || []).map((r: any) => r.chapter_id).filter(Boolean)));
      let chaptersInfo: any[] = [];
      if (chapterIds.length > 0) {
        const { data: ch } = await supabase.from("course_chapters").select("id,title,order_index").in("id", chapterIds);
        chaptersInfo = ch || [];
      }

      // If no chapters found from time_tracking ids, try to find math course chapters in DB
      if (chaptersInfo.length === 0) {
        try {
          const { data: subj } = await supabase.from("subjects").select("id,name").ilike("name", "%math%").limit(1).maybeSingle();
          if (subj && subj.id) {
            // prefer course for user's school level when possible
            let courseQuery = supabase.from("courses").select("id").eq("subject_id", subj.id).limit(1);
            if (schoolLevel) courseQuery = courseQuery.eq("school_level", schoolLevel);
            const { data: courseFound } = await courseQuery.maybeSingle();
            if (courseFound && courseFound.id) {
              const { data: ch } = await supabase.from("course_chapters").select("id,title,order_index").eq("course_id", courseFound.id).order("order_index");
              chaptersInfo = ch || [];
            }
          }
        } catch (err) {
          console.error("fetchStats: error finding math course chapters", err);
        }
      }

      // Final fallback to local static chapters
      if (chaptersInfo.length === 0) {
        chaptersInfo = mathSecondeChapters.map((c, idx) => ({ id: c.chapterId, title: c.chapterTitle, order_index: idx + 1 }));
      }

      const rows: any[] = (chaptersInfo.length > 0 ? chaptersInfo : []).map((c: any) => {
        const related = (timesData || []).filter((t: any) => t.chapter_id === c.id);
        const timeSum = related.reduce((s: number, it: any) => s + (it.time_spent_seconds || 0), 0);

        // essayer de trouver le contenu local par titre pour mapper les ids de questions
        const local = getChapterContentByTitle(c.title);
        let quizRate = null;
        if (local && subs && subs.length > 0) {
          const qIds = local.quizzes.map((q: any) => q.id);
          const relatedSubs = subs.filter((s: any) => qIds.includes(s.question_id));
          if (relatedSubs.length > 0) {
            const corr = relatedSubs.filter((s: any) => s.is_correct).length;
            quizRate = corr / relatedSubs.length;
          }
        }

        // fallback: use subject average from exam_attempts if no per-chapter data
        if (quizRate === null && subjectAvg !== null) {
          quizRate = subjectAvg;
        }

        return {
          id: c.id,
          number: c.order_index,
          title: c.title,
          timeSeconds: timeSum,
          quizRate,
          exerciseRate: subjectAvg, // best-effort fallback (no per-exercise submissions table available)
        };
      });

      setChapterRows(rows);
    } catch (err) {
      console.error("fetchStats error", err);
    }
  };

  const getRoleName = (role: string) => {
    const roles = {
      student: 'Élève',
      parent: 'Parent',
      teacher: 'Enseignant',
      admin: 'Administrateur'
    };
    return roles[role as keyof typeof roles] || role;
  };

  const getSchoolLevelName = (level: string) => {
    const levels = {
      cp: 'CP', ce1: 'CE1', ce2: 'CE2', cm1: 'CM1', cm2: 'CM2',
      sixieme: '6ème', cinquieme: '5ème', quatrieme: '4ème', troisieme: '3ème',
      seconde: 'Seconde', premiere: 'Première', terminale: 'Terminale'
    };
    return levels[level as keyof typeof levels] || level;
  };

  const handleLogout = async () => {
    await supabase.auth.signOut();
    toast({
      title: "Déconnexion",
      description: "Vous avez été déconnecté avec succès",
    });
    navigate("/");
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary"></div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      {/* Custom Header for Dashboard */}
      <header className="fixed top-0 left-0 right-0 z-50 bg-background border-b">
        <div className="container mx-auto px-4">
          <div className="flex items-center justify-between h-16">
            {/* Logo */}
            <div
              className="flex items-center gap-3 cursor-pointer hover:opacity-80 transition-opacity"
              onClick={() => navigate("/liste-cours")}
            >
              <div className="w-10 h-10 bg-blue-600 rounded-full flex items-center justify-center">
                <GraduationCap className="h-6 w-6 text-white" />
              </div>
              <span className="text-xl text-gray-900 font-bold">AcadémiePlus</span>
            </div>

            {/* Search Bar */}
            <div className="flex-1 max-w-xl mx-8">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  type="text"
                  placeholder="Rechercher un cours, une matière..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-10 w-full"
                />
              </div>
            </div>

            {/* Right Side: Premium Button + User Menu */}
            <div className="flex items-center gap-4">
              <Button
                className="bg-red-500 hover:bg-red-600 text-white font-semibold"
                onClick={() => navigate("/pricing")}
              >
                Passer Premium
              </Button>

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <div className="flex items-center gap-2 cursor-pointer hover:bg-accent rounded-lg p-2 transition-colors">
                    <Avatar className="h-8 w-8">
                      <AvatarImage src={profile?.avatar_url || undefined} />
                      <AvatarFallback>
                        {profile?.full_name?.charAt(0).toUpperCase() || 'U'}
                      </AvatarFallback>
                    </Avatar>
                    <div className="text-left hidden md:block">
                      <p className="text-sm font-medium">{profile?.full_name || 'Utilisateur'}</p>
                      <p className="text-xs text-muted-foreground">
                        {profile?.school_level && getSchoolLevelName(profile.school_level)}
                      </p>
                    </div>
                  </div>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuItem onClick={() => navigate("/account")}>
                    <UserIcon className="mr-2 h-4 w-4" />
                    <span>Gérer mon compte</span>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={handleLogout} className="text-red-600">
                    <LogOut className="mr-2 h-4 w-4" />
                    <span>Se déconnecter</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>


        </div>
      </header>

      <main className="container mx-auto px-4 py-8 mt-20">
        <div className="max-w-6xl mx-auto">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 space-y-6">
              <div className="bg-card border rounded-lg p-6">
                <div className="flex items-start justify-between">
                  <div>
                    <h2 className="text-2xl font-bold">Bonjour {profile?.full_name || 'Utilisateur'} 👋</h2>
                    <p className="text-muted-foreground mt-1">Voici votre résumé d'activité</p>
                  </div>
                  <div className="hidden sm:flex items-center gap-3">
                    <Button variant="ghost" onClick={() => navigate('/liste-cours')}>Voir mes cours</Button>
                    <Button variant="outline" onClick={() => navigate('/revision')}>Révision</Button>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mt-6">
                  <div className="bg-background rounded-md p-4">
                    <div className="text-xs text-muted-foreground">Temps total</div>
                    <div className="text-lg font-semibold">{formatTime(totalTime)}</div>
                    <div className="text-xs text-muted-foreground">sur 14 jours</div>
                  </div>
                  <div className="bg-background rounded-md p-4">
                    <div className="text-xs text-muted-foreground">Moyenne / jour</div>
                    <div className="text-lg font-semibold">{formatTime(Math.round(totalTime / 14) || 0)}</div>
                    <div className="text-xs text-muted-foreground">(sec/jour)</div>
                  </div>
                  <div className="bg-background rounded-md p-4">
                    <div className="text-xs text-muted-foreground">Précision quiz</div>
                    <div className="text-lg font-semibold">{quizAccuracy === null ? '—' : Math.round((quizAccuracy || 0) * 100) + '%'}</div>
                    <div className="text-xs text-muted-foreground">performances</div>
                  </div>
                  <div className="bg-background rounded-md p-4">
                    <div className="text-xs text-muted-foreground">Niveau</div>
                    <div className="text-lg font-semibold">{profile?.school_level ? getSchoolLevelName(profile.school_level) : '—'}</div>
                    <div className="text-xs text-muted-foreground">{profile?.role ? getRoleName(profile.role) : '—'}</div>
                  </div>
                </div>
              </div>

              <Card>
                <CardHeader>
                  <CardTitle>Évolution & répartition</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                    <div className="lg:col-span-2">
                      <div className="w-full h-48">
                        {dailySeries.length === 0 ? (
                          <div className="text-muted-foreground">Aucune donnée</div>
                        ) : (
                          <svg viewBox="0 0 560 120" className="w-full h-full">
                            {(() => {
                              const w = 560;
                              const h = 100;
                              const max = Math.max(...dailySeries, 1);
                              const step = w / Math.max(dailySeries.length - 1, 1);
                              const points = dailySeries.map((v, i) => `${i * step},${h - (v / max) * h}`).join(" ");
                              return (
                                <>
                                  <polyline fill="none" stroke="#2563EB" strokeWidth={3} points={points} />
                                  <polyline fill="rgba(37,99,235,0.08)" stroke="none" points={`${points} ${w},${h} 0,${h}`} />
                                </>
                              );
                            })()}
                          </svg>
                        )}
                      </div>
                      <div className="mt-3 text-sm text-muted-foreground">Temps passé par jour (sec) — Derniers 14 jours</div>
                    </div>

                    <div className="space-y-3">
                      <div>
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-medium">Total</span>
                          <span className="text-sm">{formatTime(totalTime)}</span>
                        </div>
                        <div className="w-full bg-slate-100 rounded h-2 mt-2">
                          <div style={{ width: `${Math.min(100, Math.round((totalTime / (3600 || 1)) * 100))}%` }} className="h-2 bg-emerald-500 rounded"></div>
                        </div>
                      </div>

                      <div>
                        <div className="text-sm font-medium mb-2">Répartition par type</div>
                        <div className="space-y-2">
                          {Object.entries(totalByType).length === 0 && (
                            <div className="text-xs text-muted-foreground">Aucune donnée</div>
                          )}
                          {Object.entries(totalByType).map(([type, secs]) => {
                            const pct = totalTime > 0 ? Math.round((secs / totalTime) * 100) : 0;
                            return (
                              <div key={type}>
                                <div className="flex items-center justify-between text-xs mb-1">
                                  <span className="capitalize">{type}</span>
                                  <span>{formatTime(secs)} • {pct}%</span>
                                </div>
                                <div className="w-full bg-slate-100 rounded h-2">
                                  <div style={{ width: `${pct}%` }} className="h-2 bg-blue-500 rounded"></div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Tableau des chapitres */}
              <Card>
                <CardHeader>
                  <CardTitle>Détails par chapitre</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="overflow-x-auto">
                    <table className="w-full table-auto border-collapse">
                      <thead>
                        <tr className="text-left text-xs text-muted-foreground">
                          <th className="p-2">#</th>
                          <th className="p-2">Chapitre</th>
                          <th className="p-2">Temps total</th>
                          <th className="p-2">Taux réussite quiz</th>
                          <th className="p-2">Taux réussite exo</th>
                          <th className="p-2">Niveau</th>
                        </tr>
                      </thead>
                      <tbody>
                        {chapterRows.length === 0 && (
                          <tr><td colSpan={6} className="p-4 text-sm text-muted-foreground">Aucune donnée de chapitres</td></tr>
                        )}
                        {chapterRows.map((r) => {
                          const time = r.timeSeconds || 0;
                          const quizRate = r.quizRate;
                          const exoRate = r.exerciseRate;
                          const timeScore = Math.min(1, time / 3600); // 1h target
                          const quizScore = quizRate ?? 0;
                          const overall = (0.5 * timeScore) + (0.5 * quizScore);
                          const level = overall >= 0.8 ? 'Avancé' : overall >= 0.6 ? 'Intermédiaire' : overall >= 0.35 ? 'Débutant' : 'À travailler';

                          return (
                            <tr key={r.id} className="border-t">
                              <td className="p-2 align-top">{r.number ?? '—'}</td>
                              <td className="p-2 align-top">{r.title}</td>
                              <td className="p-2 align-top">{formatTime(time)}</td>
                              <td className="p-2 align-top">{quizRate === null ? '—' : Math.round(quizRate * 100) + '%'}</td>
                              <td className="p-2 align-top">{exoRate === null ? '—' : Math.round(exoRate * 100) + '%'}</td>
                              <td className="p-2 align-top">{level}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </CardContent>
              </Card>
            </div>

            <aside className="space-y-6">
              <Card>
                <CardHeader>
                  <CardTitle>Profil</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="flex items-center gap-4">
                    <Avatar className="h-14 w-14">
                      <AvatarImage src={profile?.avatar_url || undefined} />
                      <AvatarFallback>{profile?.full_name?.charAt(0).toUpperCase() || 'U'}</AvatarFallback>
                    </Avatar>
                    <div>
                      <div className="font-semibold">{profile?.full_name || 'Utilisateur'}</div>
                      <div className="text-xs text-muted-foreground">{profile?.email || ''}</div>
                      <div className="text-xs text-muted-foreground mt-1">{profile?.school_level ? getSchoolLevelName(profile.school_level) : ''}</div>
                    </div>
                  </div>

                  <div className="mt-4">
                    <div className="text-xs text-muted-foreground">Engagement (objectif 1h)</div>
                    <div className="w-full bg-slate-100 rounded h-3 mt-2">
                      <div className="h-3 bg-emerald-500 rounded" style={{ width: `${Math.min(100, Math.round((totalTime / 3600) * 100))}%` }} />
                    </div>
                    <div className="text-xs mt-1">{Math.min(100, Math.round((totalTime / 3600) * 100))}%</div>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Actions rapides</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="flex flex-col gap-2">
                    <Button onClick={() => navigate('/liste-cours')}>Ouvrir mes cours</Button>
                    <Button variant="ghost" onClick={() => navigate('/simulation')}>Faire un quiz</Button>
                    <Button variant="outline" onClick={() => navigate('/revision')}>Réviser</Button>
                  </div>
                </CardContent>
              </Card>

            </aside>
          </div>
        </div>
      </main>
    </div>
  );
};

export default Dashboard;
