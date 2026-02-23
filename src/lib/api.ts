import { supabase } from '@/integrations/supabase/client';

const BASE_URL = import.meta.env.VITE_API_BASE_URL;
const ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

type RequestMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

async function fetchWrapper<T>(endpoint: string, method: RequestMethod = 'GET', body?: any): Promise<T> {
    const token = localStorage.getItem('token');

    const headers: HeadersInit = {
        'Content-Type': 'application/json',
        'apikey': ANON_KEY,
        'Authorization': token ? `Bearer ${token}` : `Bearer ${ANON_KEY}`,
    };



    console.log(`[API] ${method} ${endpoint}`, { headers, body });

    const options: RequestInit = {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
    };

    const response = await fetch(`${BASE_URL}${endpoint}`, options);

    if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || errorData.message || `API Error: ${response.status}`);
    }

    // Handle empty responses (e.g., 204 No Content or strictly empty 200)
    const text = await response.text();
    return text ? JSON.parse(text) : {} as T;
}

async function supabaseDirect<T>(table: string, method: RequestMethod = 'GET', body?: any, query: string = '', single: boolean = false): Promise<T> {
    const token = localStorage.getItem('token');
    const url = `${import.meta.env.VITE_SUPABASE_URL}/rest/v1/${table}${query}`;

    const headers: HeadersInit = {
        'apikey': ANON_KEY,
        'Content-Type': 'application/json',
        'Prefer': 'return=representation'
    };

    if (token) {
        headers['Authorization'] = `Bearer ${token}`;
    }

    console.log(`[Supabase Direct] ${method} ${table}${query}`, { body });

    const options: RequestInit = {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
    };

    const response = await fetch(url, options);

    if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        console.error(`[Supabase Direct] Error:`, errorData);
        throw new Error(errorData.message || errorData.error || `DB Error: ${response.status}`);
    }

    const text = await response.text();
    const data = text ? JSON.parse(text) : (single ? null : []);

    if (single && Array.isArray(data)) {
        return data[0] as T;
    }
    return data as T;
}

export const api = {
    auth: {
        register: (data: { name: string, email: string, password: string, role: 'STUDENT' | 'INSTRUCTOR' }) =>
            fetchWrapper<{ token: string, user: any }>('/auth/register', 'POST', data),

        login: (data: { email: string, password: string }) =>
            fetchWrapper<{ token: string, user: any }>('/auth/login', 'POST', data),

        getMe: () => fetchWrapper<{ user: any }>('/auth/me', 'GET'),
    },

    courses: {
        list: async () => {
            console.log("[API] Listing courses via Direct REST");
            // 1. Fetch courses via Direct REST
            const courses = await supabaseDirect<any[]>('courses', 'GET');
            if (!courses || courses.length === 0) return [];

            // 2. Fetch ALL modules and lessons for those courses (manual join)
            const courseIds = courses.map(c => c.id);
            const modules = await supabaseDirect<any[]>('modules', 'GET', undefined, `?course_id=in.(${courseIds.join(',')})&order=order.asc`);

            let lessons: any[] = [];
            if (modules.length > 0) {
                const moduleIds = modules.map(m => m.id);
                lessons = await supabaseDirect<any[]>('lessons', 'GET', undefined, `?module_id=in.(${moduleIds.join(',')})&order=order.asc`);
            }

            // 3. Fetch instructors via Direct REST
            const instructorIds = [...new Set(courses.map(c => c.instructor_id))];
            const profiles = await supabaseDirect<any[]>('profiles', 'GET', undefined, `?id=in.(${instructorIds.join(',')})`);
            const profileMap = new Map(profiles?.map(p => [p.id, p]));

            // 4. Group modules by course and lessons by module
            const lessonsByModule = lessons.reduce((acc, l) => {
                if (!acc[l.module_id]) acc[l.module_id] = [];
                acc[l.module_id].push(l);
                return acc;
            }, {} as Record<string, any[]>);

            const modulesByCourse = modules.reduce((acc, m) => {
                if (!acc[m.course_id]) acc[m.course_id] = [];
                acc[m.course_id].push({
                    ...m,
                    lessons: lessonsByModule[m.id] || []
                });
                return acc;
            }, {} as Record<string, any[]>);

            return courses.map(course => ({
                ...course,
                instructor: profileMap.get(course.instructor_id) || { name: 'Unknown' },
                modules: modulesByCourse[course.id] || []
            }));
        },

        get: async (id: string) => {
            console.log(`[API] Fetching course ${id} via Direct REST`);
            const course = await supabaseDirect<any>('courses', 'GET', undefined, `?id=eq.${id}`, true);
            if (!course) return null;

            // Fetch instructor via Direct REST
            const instructor = await supabaseDirect<any>('profiles', 'GET', undefined, `?id=eq.${course.instructor_id}`, true);

            // Fetch modules & lessons (manual join for reliability)
            const modules = await supabaseDirect<any[]>('modules', 'GET', undefined, `?course_id=eq.${id}&order=order.asc`);

            let lessons: any[] = [];
            if (modules.length > 0) {
                const moduleIds = modules.map(m => m.id);
                lessons = await supabaseDirect<any[]>('lessons', 'GET', undefined, `?module_id=in.(${moduleIds.join(',')})&order=order.asc`);
            }

            const lessonsByModule = lessons.reduce((acc, l) => {
                if (!acc[l.module_id]) acc[l.module_id] = [];
                acc[l.module_id].push(l);
                return acc;
            }, {} as Record<string, any[]>);

            const sortedModules = modules?.map(mod => ({
                ...mod,
                lessons: lessonsByModule[mod.id] || []
            }));

            return {
                ...course,
                instructor: instructor || { name: 'Unknown' },
                modules: sortedModules
            };
        },

        create: async (data: any, userId?: string) => {
            let finalUserId = userId || data.instructor_id;

            if (!finalUserId) {
                try {
                    const res = await api.auth.getMe();
                    finalUserId = res.user?.id;
                } catch (err) { }
            }

            const body = {
                ...data,
                instructor_id: finalUserId,
                is_published: data.is_published ?? true,
                rating: data.rating ?? 0
            };

            console.log("[API] Creating course via Direct REST:", body);
            return supabaseDirect<any>('courses', 'POST', body, '', true);
        },

        update: async (id: string, data: any) => {
            console.log(`[API] Updating course ${id} via Direct REST:`, data);
            return supabaseDirect<any>('courses', 'PATCH', data, `?id=eq.${id}`, true);
        },

        delete: (id: string) => supabaseDirect<any>('courses', 'DELETE', undefined, `?id=eq.${id}`),

        enroll: async (id: string, userId?: string) => {
            let finalUserId = userId;
            if (!finalUserId) {
                try {
                    const res = await api.auth.getMe();
                    finalUserId = res.user?.id;
                } catch (err) {
                    console.error("[API] getMe() failed in enroll:", err);
                }
            }

            if (!finalUserId) {
                throw new Error("User not identified. Please log in again.");
            }

            console.log(`[API] Enrolling user ${finalUserId} in course ${id} via Direct REST`);

            // Check if already enrolled (using direct REST)
            try {
                const existing = await supabaseDirect<any>('enrollments', 'GET', undefined, `?course_id=eq.${id}&user_id=eq.${finalUserId}&select=id`, true);
                if (existing && existing.id) {
                    console.log("[API] User already enrolled");
                    return existing;
                }
            } catch (e) {
                // Ignore 404/Empty
            }

            const enrollment = await supabaseDirect<any>('enrollments', 'POST', {
                course_id: id,
                user_id: finalUserId,
                progress: 0,
                completed_lessons: []
            }, '', true);

            console.log("[API] Enrollment successful:", enrollment);
            return enrollment;
        },

        togglePublish: async (id: string, isPublished: boolean) => {
            console.log(`[API] Toggling publish for course ${id} to ${isPublished}`);
            return supabaseDirect<any>('courses', 'PATCH', { is_published: isPublished }, `?id=eq.${id}`, true);
        },

        addModule: (courseId: string, data: { title: string, description: string, order?: number }) =>
            supabaseDirect<any>('modules', 'POST', { ...data, course_id: courseId, order: data.order || 0 }, '', true),

        removeModule: (_courseId: string, moduleId: string) =>
            supabaseDirect<any>('modules', 'DELETE', undefined, `?id=eq.${moduleId}`),

        addLesson: (_courseId: string, moduleId: string, data: any) => {
            // Strict whitelist of columns for the lessons table
            const body: any = {
                module_id: moduleId,
                title: data.title,
                content: data.content || data.videoUrl || data.video_url || '',
                content_type: (data.content_type || data.contentType || data.type || 'VIDEO').toUpperCase(),
                duration: data.duration || '',
                order: data.order || 0
            };

            // Map common content types to allowed enum values
            if (body.content_type === 'ARTICLE' || body.content_type === 'TEXT') body.content_type = 'TEXT';
            if (!['VIDEO', 'TEXT', 'QUIZ'].includes(body.content_type)) body.content_type = 'VIDEO';

            console.log("[API] Adding lesson with sanitized body:", body);
            return supabaseDirect<any>('lessons', 'POST', body, '', true);
        },

        updateLesson: (_courseId: string, _moduleId: string, lessonId: string, data: any) => {
            // Strict whitelist of columns for the lessons table
            const body: any = {};
            if (data.title !== undefined) body.title = data.title;
            if (data.content !== undefined) body.content = data.content;
            if (data.videoUrl !== undefined || data.video_url !== undefined) body.content = data.videoUrl || data.video_url;
            if (data.contentType !== undefined || data.content_type !== undefined || data.type !== undefined) {
                body.content_type = (data.contentType || data.content_type || data.type).toUpperCase();
                if (body.content_type === 'ARTICLE' || body.content_type === 'TEXT') body.content_type = 'TEXT';
                if (!['VIDEO', 'TEXT', 'QUIZ'].includes(body.content_type)) body.content_type = 'VIDEO';
            }
            if (data.duration !== undefined) body.duration = data.duration;
            if (data.order !== undefined) body.order = data.order;

            console.log(`[API] Updating lesson ${lessonId} with sanitized body:`, body);
            return supabaseDirect<any>('lessons', 'PATCH', body, `?id=eq.${lessonId}`, true);
        },

        removeLesson: (_courseId: string, _moduleId: string, lessonId: string) =>
            supabaseDirect<any>('lessons', 'DELETE', undefined, `?id=eq.${lessonId}`),
    },

    enrollments: {
        list: async (userId?: string) => {
            let finalUserId = userId;
            if (!finalUserId) {
                try {
                    const res = await api.auth.getMe();
                    finalUserId = res.user?.id;
                } catch (e) {
                    console.warn("[API] Could not identify user for enrollments list");
                }
            }

            if (!finalUserId) return [];

            // Fetch enrollments for current user via Direct REST
            console.log(`[API] Fetching enrollments for user ${finalUserId} via Direct REST`);
            const enrollments = await supabaseDirect<any[]>('enrollments', 'GET', undefined, `?user_id=eq.${finalUserId}`);

            if (!enrollments || enrollments.length === 0) return [];

            // Fetch related courses via Direct REST
            const courseIds = enrollments.map(e => e.course_id);
            const courses = await supabaseDirect<any[]>('courses', 'GET', undefined, `?id=in.(${courseIds.join(',')})`);

            // Fetch instructors for those courses via Direct REST
            const instructorIds = [...new Set(courses?.map(c => c.instructor_id) || [])];
            const profiles = await supabaseDirect<any[]>('profiles', 'GET', undefined, `?id=in.(${instructorIds.join(',')})`);
            const profileMap = new Map(profiles?.map(p => [p.id, p]));
            const courseMap = new Map(courses?.map(c => [c.id, {
                ...c,
                instructor: profileMap.get(c.instructor_id) || { name: 'Unknown' }
            }]));
            return enrollments.map(e => ({
                ...e,
                course: courseMap.get(e.course_id)
            }));
        },
        updateProgress: async (id: string, data: { progress: number, completed_lessons: string[] }) => {
            const updated = await supabaseDirect<any>('enrollments', 'PATCH', {
                progress: data.progress,
                completed_lessons: data.completed_lessons
            }, `?id=eq.${id}`, true);
            return updated;
        },
    },

    users: {
        get: (id: string) => fetchWrapper<any>(`/users/${id}`, 'GET'),
        update: (id: string, data: { name?: string, avatar?: string, bio?: string }) =>
            fetchWrapper<any>(`/users/${id}`, 'PUT', data),
        listProfiles: () => supabaseDirect<any[]>('profiles', 'GET'),
        listUserRoles: () => supabaseDirect<any[]>('user_roles', 'GET')
    },

    certificates: {
        list: () => supabaseDirect<any[]>('certificates', 'GET'),
        getUserCertificates: (userId: string) =>
            supabaseDirect<any[]>('certificates', 'GET', undefined, `?user_id=eq.${userId}`)
    },

    admin: {
        getAllEnrollments: () => supabaseDirect<any[]>('enrollments', 'GET')
    }
};
