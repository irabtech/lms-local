
import { createClient } from '@supabase/supabase-js';
import * as fs from 'fs';

const SUPABASE_URL = "https://ikcbyfzpfqtmyiwtyhzp.supabase.co";
const SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImlrY2J5ZnpwZnF0bXlpd3R5aHpwIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3MTYzMzU3MCwiZXhwIjoyMDg3MjA5NTcwfQ.jkdnVmh9a4ECMDGLOa8FhbckZCsEhGkd2eGdlTCvv2g";

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

async function test() {
    let output = `Testing connection to: ${SUPABASE_URL}\n`;

    // 1. Fetch ALL courses without any filters to see what exists in DB
    output += "\n--- Fetching ALL Courses (Raw) ---\n";
    const { data: allCourses, error: allError } = await supabase.from('courses').select('*');
    if (allError) {
        output += `Error fetching all courses: ${allError.message}\n`;
    } else {
        output += `Total Courses in DB: ${allCourses.length}\n`;
        allCourses.forEach(c => {
            output += `- [${c.id}] ${c.title} (Published: ${c.is_published}, Instructor: ${c.instructor_id})\n`;
        });
    }

    // 2. Mock 'get enrollments' logic
    output += "\n--- Enrollment Logic Test ---\n";
    // We can't easily test auth-dependent RLS without a user token, 
    // but we can check if the 'enrollments' table is accessible generally or if it has public rows.
    // Ideally we'd need a valid access token here.
    const { data: publicEnrollments, error: enrollError } = await supabase.from('enrollments').select('*').limit(5);
    if (enrollError) {
        output += `Error fetching enrollments: ${enrollError.message}\n`;
    } else {
        output += `Visible Enrollments (Anonymous): ${publicEnrollments.length}\n`;
    }

    fs.writeFileSync('test_debug.txt', output);
    console.log("Done");
}

test();
