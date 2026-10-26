import { AdminForm } from "@/components/admin/AdminForm";
import { TextField } from "@/components/admin/Fields";
import { deleteCategoryAction, saveCategoryAction } from "@/lib/admin/actions";
import { requireAdmin } from "@/lib/auth/session";
import { db } from "@/lib/db";

export default async function AdminCategoriesPage() {
  await requireAdmin();
  const categories = await db.category.findMany({ orderBy: [{ sortOrder: "asc" }, { name: "asc" }], include: { _count: { select: { courses: true } } } });
  return (
    <>
      <div className="admin-head">
        <h1>Categories</h1>
      </div>
      {categories.map((c) => (
        <section key={c.id} className="card admin-section">
          <AdminForm action={saveCategoryAction} submitLabel="Save" hidden={{ id: c.id }} inline>
            <TextField label="Name" name="name" defaultValue={c.name} required />
            <TextField label="Slug" name="slug" defaultValue={c.slug} required />
            <TextField label="Order" name="sortOrder" type="number" min={0} defaultValue={c.sortOrder} />
          </AdminForm>
          <p className="muted">
            {c._count.courses} course{c._count.courses === 1 ? "" : "s"}
          </p>
          {c._count.courses === 0 && <AdminForm action={deleteCategoryAction} submitLabel="Delete" hidden={{ id: c.id }} variant="danger" confirm="Delete this category?" inline />}
        </section>
      ))}
      <section className="card admin-section">
        <h2 className="admin-h2">New category</h2>
        <AdminForm action={saveCategoryAction} submitLabel="Add category" inline>
          <TextField label="Name" name="name" required />
          <TextField label="Slug" name="slug" required placeholder="data-science" />
          <TextField label="Order" name="sortOrder" type="number" min={0} defaultValue={categories.length + 1} />
        </AdminForm>
      </section>
    </>
  );
}
